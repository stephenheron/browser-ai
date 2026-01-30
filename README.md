# Browser-AI

**This is a prototype/proof-of-concept.** It's an exploration of connecting an AI agent to web-based MCP (Model Context Protocol) servers through a browser extension.

## What is this?

An Electron app + Chrome extension that lets you chat with a Claude AI agent that can use tools exposed by websites via MCP. The agent can:

- Connect to remote MCP servers (e.g., trivago) and use their tools
- Access your device location
- Pick photos from your filesystem
- Request permission before using sensitive tools

## Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  Chrome         │────▶│  Electron App    │────▶│  MCP Servers    │
│  Extension      │     │  (Claude Agent)  │     │  (e.g. trivago) │
└─────────────────┘     └──────────────────┘     └─────────────────┘
```

- **Electron App**: Hosts the Claude agent, manages tool permissions, provides local tools
- **Chrome Extension**: Side panel UI to send messages to the agent from any webpage
- **MCP Servers**: External services that expose tools the agent can use

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create a `.env` file with your Anthropic API key:
   ```
   ANTHROPIC_API_KEY=your-key-here
   ```

3. Run the app:
   ```bash
   npm start
   ```

4. Load the Chrome extension:
   - Go to `chrome://extensions`
   - Enable "Developer mode"
   - Click "Load unpacked" and select the `extension/` folder

## Development

```bash
npm run dev    # Watch mode with auto-rebuild
```

Press `Cmd+R` (Mac) or `Ctrl+R` (Win/Linux) in the Electron window to rebuild and reload.

## License

ISC
