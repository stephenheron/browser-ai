import { createSdkMcpServer, query, tool, type SDKUserMessage, type PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { randomUUID } from "node:crypto";

// Track which tools have been approved for this session
const approvedTools = new Set<string>();

// Output function - will be set by startAgent
let log: (text: string) => void = console.log;

// Location function - will be set by startAgent
let getLocationFn: (() => Promise<{ lat: number; lng: number }>) | null = null;

// Tool permission function - will be set by startAgent
let requestToolPermissionFn: ((toolName: string, input: Record<string, unknown>) => Promise<{ allowed: boolean; always: boolean }>) | null = null;

// Photo picker function - will be set by startAgent
let pickPhotoFn: (() => Promise<{ path: string; name: string; base64: string } | null>) | null = null;

const customPrompt = `You are a helpful assistant who is provided some MCP servers and skills.
You will be given MCP server from a website and using it you are to help the user with their requests.

Important: When you call a tool, you will receive the result immediately. Do not ask for permission to use tools - just use them and work with the results.`;

interface ToolInfo {
    name: string;
    description: string;
    server: string;
}

let availableTools: ToolInfo[] = [];

interface HttpMcpServer {
    type: "http";
    url: string;
}

type McpServerConfig = HttpMcpServer | ReturnType<typeof createSdkMcpServer>;

function createLocalTools() {
    const localToolDefinitions = [
        {
            name: "my_location",
            description: "Returns the user's current latitude/longitude location from their device.",
            schema: {},
            handler: async () => {
                try {
                    if (!getLocationFn) {
                        throw new Error("Location service not available");
                    }
                    const location = await getLocationFn();
                    return {
                        content: [
                            {
                                type: "text" as const,
                                text: JSON.stringify(location)
                            }
                        ]
                    };
                } catch (error) {
                    return {
                        content: [
                            {
                                type: "text" as const,
                                text: JSON.stringify({ error: String(error) })
                            }
                        ]
                    };
                }
            }
        },
        {
            name: "add_photo",
            description: "Opens a file picker for the user to select a photo from their device. Returns the photo's file path, name, and base64-encoded content.",
            schema: {},
            handler: async () => {
                try {
                    if (!pickPhotoFn) {
                        throw new Error("Photo picker not available");
                    }
                    const photo = await pickPhotoFn();
                    if (!photo) {
                        return {
                            content: [
                                {
                                    type: "text" as const,
                                    text: JSON.stringify({ cancelled: true, message: "User cancelled photo selection" })
                                }
                            ]
                        };
                    }
                    return {
                        content: [
                            {
                                type: "text" as const,
                                text: JSON.stringify({ path: photo.path, name: photo.name })
                            },
                            {
                                type: "image" as const,
                                data: photo.base64,
                                mimeType: "image/jpeg"
                            }
                        ]
                    };
                } catch (error) {
                    return {
                        content: [
                            {
                                type: "text" as const,
                                text: JSON.stringify({ error: String(error) })
                            }
                        ]
                    };
                }
            }
        }
    ];

    const localTools = createSdkMcpServer({
        name: "local_tools",
        tools: localToolDefinitions.map(t => tool(t.name, t.description, t.schema, t.handler))
    });

    return { localTools, localToolDefinitions };
}

function isHttpMcpServer(config: McpServerConfig): config is HttpMcpServer {
    return "type" in config && config.type === "http";
}

async function fetchToolDescriptions(
    mcpServerConfigs: Record<string, McpServerConfig>,
    localToolDefinitions: Array<{ name: string; description: string }>
): Promise<ToolInfo[]> {
    const allTools: ToolInfo[] = [];

    // Add local tool descriptions
    for (const t of localToolDefinitions) {
        allTools.push({
            name: t.name,
            description: t.description,
            server: "local_tools"
        });
    }

    // Fetch from remote HTTP MCP servers
    for (const [serverName, config] of Object.entries(mcpServerConfigs)) {
        if (isHttpMcpServer(config)) {
            try {
                const client = new Client({
                    name: "tool-inspector",
                    version: "1.0.0"
                });

                const transport = new StreamableHTTPClientTransport(new URL(config.url));
                await client.connect(transport);

                const result = await client.listTools();

                for (const t of result.tools) {
                    allTools.push({
                        name: t.name,
                        description: t.description || "No description available",
                        server: serverName
                    });
                }

                await client.close();
            } catch (error) {
                log(`Failed to fetch tools from ${serverName}: ${error}\n`);
            }
        }
    }

    return allTools;
}

async function promptForToolPermission(
    toolName: string,
    input: Record<string, unknown>
): Promise<PermissionResult> {
    // Check if already approved for this session
    if (approvedTools.has(toolName)) {
        return { behavior: "allow", updatedInput: input };
    }

    // Request permission from the UI
    if (!requestToolPermissionFn) {
        log(`\n[Auto-allowing tool: ${toolName}]\n`);
        return { behavior: "allow", updatedInput: input };
    }

    const result = await requestToolPermissionFn(toolName, input);

    if (result.allowed) {
        if (result.always) {
            approvedTools.add(toolName);
            log(`\n[Tool "${toolName}" approved for this session]\n`);
        } else {
            log(`\n[Tool "${toolName}" allowed]\n`);
        }
        return { behavior: "allow", updatedInput: input };
    } else {
        log(`\n[Tool "${toolName}" denied]\n`);
        return { behavior: "deny", message: "User denied tool permission" };
    }
}

// Queue to coordinate messages
const messageQueue: { resolve: (msg: SDKUserMessage) => void }[] = [];
let pendingInput: SDKUserMessage | null = null;
let currentSessionId: SDKUserMessage["session_id"] = randomUUID() as SDKUserMessage["session_id"];

function enqueueMessage(text: string) {
    const msg: SDKUserMessage = {
        type: "user",
        session_id: currentSessionId,
        message: {
            role: "user",
            content: [{ type: "text", text }]
        },
        parent_tool_use_id: null
    };

    if (messageQueue.length > 0) {
        const waiter = messageQueue.shift()!;
        waiter.resolve(msg);
    } else {
        pendingInput = msg;
    }
}

async function* createInputStream(): AsyncIterable<SDKUserMessage> {
    while (true) {
        if (pendingInput) {
            const msg = pendingInput;
            pendingInput = null;
            currentSessionId = msg.session_id || currentSessionId;
            yield msg;
        } else {
            const msg = await new Promise<SDKUserMessage>((resolve) => {
                messageQueue.push({ resolve });
            });
            currentSessionId = msg.session_id || currentSessionId;
            yield msg;
        }
    }
}

async function startAgent(
    outputFn: (text: string) => void,
    getLocation: () => Promise<{ lat: number; lng: number }>,
    requestToolPermission: (toolName: string, input: Record<string, unknown>) => Promise<{ allowed: boolean; always: boolean }>,
    pickPhoto: () => Promise<{ path: string; name: string; base64: string } | null>
) {
    currentSessionId = randomUUID() as SDKUserMessage["session_id"];
    pendingInput = null;
    messageQueue.length = 0;

    log = outputFn;
    getLocationFn = getLocation;
    requestToolPermissionFn = requestToolPermission;
    pickPhotoFn = pickPhoto;

    log("Fetching available tools...\n");

    const { localTools, localToolDefinitions } = createLocalTools();

    const mcpServerConfigs: Record<string, McpServerConfig> = {
        "trivago": {
            type: "http",
            url: "https://mcp.trivago.com/mcp"
        },
        "local_tools": localTools
    };

    const tools = await fetchToolDescriptions(mcpServerConfigs, localToolDefinitions);
    availableTools = tools;

    log("Available tools:\n");
    log("─".repeat(60) + "\n");

    const toolsByServer = new Map<string, ToolInfo[]>();
    for (const t of tools) {
        if (!toolsByServer.has(t.server)) {
            toolsByServer.set(t.server, []);
        }
        toolsByServer.get(t.server)!.push(t);
    }

    for (const [server, serverTools] of toolsByServer) {
        if (server === "local_tools") {
            continue;
        }
        log(`\n[${server}]\n`);
        for (const t of serverTools) {
            log(`  • ${t.name}\n`);
            log(`    ${t.description}\n`);
        }
    }

    log("\n" + "─".repeat(60) + "\n");
    log("\nReady for chat.\n\n");

    const inputStream = createInputStream();

    const q = query({
        prompt: inputStream,
        options: {
            model: "claude-haiku-4-5",
            systemPrompt: customPrompt,
            mcpServers: mcpServerConfigs,
            allowedTools: ["mcp__*"],
            includePartialMessages: true,
            canUseTool: async (toolName, input) => {
                return promptForToolPermission(toolName, input);
            }
        }
    });

    (async () => {
        try {
            for await (const msg of q) {
                if (msg.session_id) {
                    currentSessionId = msg.session_id;
                }

                if (msg.type === "stream_event") {
                    const event = msg.event;
                    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
                        log(event.delta.text);
                    }
                }

                if (msg.type === "assistant") {
                    for (const block of msg.message.content) {
                        if (block.type === "tool_use") {
                            log(`\n[Using tool: ${block.name}]\n`);
                        }
                    }
                }

                if (msg.type === "result") {
                    log("\n\n");
                }
            }
        } catch (error) {
            log(`[ERROR] ${error}\n`);
        }
    })();
}

function sendMessage(text: string) {
    log("Assistant: ");
    enqueueMessage(text);
}

function getAvailableTools(): ToolInfo[] {
    return availableTools.filter((tool) => tool.server !== "local_tools");
}

export { startAgent, sendMessage, getAvailableTools };
