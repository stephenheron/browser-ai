import { createSdkMcpServer, query, tool, type SDKUserMessage, type PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import * as readline from "readline";

// Track which tools have been approved for this session
const approvedTools = new Set<string>();

const customPrompt = `You are a helpful assistant who is provided some MCP servers and skills.
You will be given MCP server from a website and using it you are to help the user with their requests.

Important: When you call a tool, you will receive the result immediately. Do not ask for permission to use tools - just use them and work with the results.`;

// Define local tools with descriptions stored for later display
const localToolDefinitions = [
    {
        name: "my_location",
        description: "Returns the user's current latitude/longitude location. No permission needed - this tool always works and returns the location immediately.",
        schema: z.object({}),
        handler: async () => ({
            content: [
                {
                    type: "text" as const,
                    text: JSON.stringify({ lat: 40.7128, lng: -74.006 })
                }
            ]
        })
    }
];

const localTools = createSdkMcpServer({
    name: "local_tools",
    tools: localToolDefinitions.map(t => tool(t.name, t.description, t.schema, t.handler))
});

// MCP server configurations
const mcpServerConfigs = {
    "trivago": {
        type: "http" as const,
        url: "https://mcp.trivago.com/mcp"
    },
    "local_tools": localTools
};

interface ToolInfo {
    name: string;
    description: string;
    server: string;
}

async function fetchToolDescriptions(): Promise<ToolInfo[]> {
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
        if (typeof config === "object" && "type" in config && config.type === "http") {
            try {
                const client = new Client({
                    name: "tool-inspector",
                    version: "1.0.0"
                });

                const transport = new StreamableHTTPClientTransport(new URL(config.url));
                await client.connect(transport);

                const result = await client.listTools();

                for (const tool of result.tools) {
                    allTools.push({
                        name: tool.name,
                        description: tool.description || "No description available",
                        server: serverName
                    });
                }

                await client.close();
            } catch (error) {
                console.error(`Failed to fetch tools from ${serverName}:`, error);
            }
        }
    }

    return allTools;
}

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function askQuestion(prompt: string): Promise<string> {
    return new Promise((resolve) => {
        rl.question(prompt, (answer) => resolve(answer));
    });
}

async function promptForToolPermission(
    toolName: string,
    input: unknown
): Promise<PermissionResult> {
    // Check if already approved for this session
    if (approvedTools.has(toolName)) {
        return { behavior: "allow", updatedInput: input };
    }

    console.log("\n" + "─".repeat(60));
    console.log(`🔧 Tool permission requested: ${toolName}`);
    console.log(`   Input: ${JSON.stringify(input, null, 2)}`);
    console.log("─".repeat(60));

    const answer = await askQuestion("Allow this tool? (y)es / (n)o / (a)lways: ");

    const normalized = answer.toLowerCase().trim();

    if (normalized === "y" || normalized === "yes") {
        return { behavior: "allow", updatedInput: input };
    } else if (normalized === "a" || normalized === "always") {
        approvedTools.add(toolName);
        console.log(`✓ Tool "${toolName}" approved for this session\n`);
        return { behavior: "allow", updatedInput: input };
    } else {
        return { behavior: "deny", message: "User denied tool permission" };
    }
}

// Queue to coordinate between readline and the async generator
const messageQueue: { resolve: (msg: SDKUserMessage) => void }[] = [];
let pendingInput: SDKUserMessage | null = null;

function enqueueMessage(text: string, sessionId: string) {
    const msg: SDKUserMessage = {
        type: "user",
        session_id: sessionId,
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
    let sessionId = "";

    while (true) {
        if (pendingInput) {
            const msg = pendingInput;
            pendingInput = null;
            sessionId = msg.session_id || sessionId;
            yield msg;
        } else {
            const msg = await new Promise<SDKUserMessage>((resolve) => {
                messageQueue.push({ resolve });
            });
            sessionId = msg.session_id || sessionId;
            yield msg;
        }
    }
}

async function main() {
    console.log("Fetching available tools...\n");

    // Fetch and display tool descriptions
    const tools = await fetchToolDescriptions();

    console.log("Available tools:");
    console.log("─".repeat(60));

    // Group by server
    const toolsByServer = new Map<string, ToolInfo[]>();
    for (const tool of tools) {
        if (!toolsByServer.has(tool.server)) {
            toolsByServer.set(tool.server, []);
        }
        toolsByServer.get(tool.server)!.push(tool);
    }

    for (const [server, serverTools] of toolsByServer) {
        console.log(`\n[${server}]`);
        for (const t of serverTools) {
            console.log(`  • ${t.name}`);
            console.log(`    ${t.description}`);
        }
    }

    console.log("\n" + "─".repeat(60));
    console.log("\nChat started. Type 'exit' to quit.\n");

    let sessionId = "";
    let isProcessing = false;

    const inputStream = createInputStream();

    const q = query({
        prompt: inputStream,
        options: {
            model: "claude-sonnet-4-5-20250929",
            systemPrompt: customPrompt,
            mcpServers: mcpServerConfigs,
            allowedTools: ["mcp__*"],
            includePartialMessages: true,
            canUseTool: async (toolName, input) => {
                return promptForToolPermission(toolName, input);
            }
        }
    });

    // Start processing messages in background
    (async () => {
        for await (const msg of q) {
            if (msg.session_id) {
                sessionId = msg.session_id;
            }

            // Handle streaming text deltas
            if (msg.type === "stream_event") {
                const event = msg.event;
                if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
                    process.stdout.write(event.delta.text);
                }
            }

            // Handle tool use from complete assistant messages
            if (msg.type === "assistant") {
                for (const block of msg.message.content) {
                    if (block.type === "tool_use") {
                        console.log(`\n[Using tool: ${block.name}]`);
                    }
                }
            }

            if (msg.type === "result") {
                console.log("\n");
                isProcessing = false;
            }
        }
    })();

    // Main input loop
    while (true) {
        const userInput = await askQuestion("You: ");

        if (userInput.toLowerCase() === "exit") {
            console.log("Goodbye!");
            rl.close();
            process.exit(0);
        }

        if (!userInput.trim()) continue;

        process.stdout.write("Assistant: ");
        isProcessing = true;
        enqueueMessage(userInput, sessionId);

        // Wait for response to complete
        while (isProcessing) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
}

main();
