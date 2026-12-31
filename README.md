# Attempts MCP server

An [MCP](https://modelcontextprotocol.io) server for [Attempts](https://attempts.ai), the managed fine-tuning platform: upload a JSONL dataset, train a custom model on an open-weight base model with LoRA, deploy it, and pay from prepaid credits.

With this server, an AI coding agent (Claude Code, Cursor, Claude Desktop or any MCP client) can check your fine-tuning dataset before you upload it, work out how many training tokens a run will use, walk you through the console steps, and call the model you deployed.

## Tools

| Tool | What it does | Network |
| --- | --- | --- |
| `validate_dataset` | Checks a local `.jsonl` file against the rules Attempts applies on upload (UTF-8, up to 50 MB, `input`/`expected` or `messages` rows, a group key on every row, at least 3 groups) and lists every problem with its row, line and a fix. Also [warns](#warnings-rows-that-pass-but-train-the-wrong-thing) about rows that pass but would train the wrong thing. Field names can be changed. | None: the file stays on your machine |
| `estimate_training_tokens` | Training examples × tokens per example × epochs, from a local file or from counts, plus a link to the [cost estimator](https://attempts.ai/tools/fine-tuning-cost-estimator/) with the numbers filled in. States no price. | None |
| `get_console_steps` | The exact steps a person takes in the console to set up billing, upload a dataset, start a training run, follow it, deploy, stop a deployment and manage API keys, with the page and docs link for each. | None |
| `chat_with_deployment` | Sends chat messages to a model you have deployed and returns its answer. | `https://attempts.ai`, with your workspace API key |

The dataset checks come from the open-source [jsonl-dataset-checker](https://github.com/attempts-ai/jsonl-dataset-checker), the same rules as the [online validator](https://attempts.ai/tools/jsonl-dataset-checker/).

### Warnings: rows that pass but train the wrong thing

A file can meet every upload rule and still teach the model something you did not intend. When a file passes, `validate_dataset` looks for two such cases:

- **JSON answers stored as bare objects.** `"expected": {"total": 310.5, "po_number": null}` is accepted, but training turns it into the text `{'total': 310.5, 'po_number': None}`. That is not valid JSON, and the model learns to copy it. Store the answer as text instead: `"expected": "{\"total\": 310.5, \"po_number\": null}"`.
- **A `tools` list on chat rows.** It is checked but not used in Self-Service training, where the model sees only the messages.

```text
The dataset passes: 4 rows, format mixed, 4 groups.
Warning: 3 rows (lines 1, 3, 4): 'input' or 'expected' holds a bare JSON object or list. The upload accepts it, but training turns it into text with single quotes, True and None, which is not valid JSON, and the model learns to copy it. Fix: Store the JSON as text: json.dumps(value, ensure_ascii=False) in Python, JSON.stringify(value) in JavaScript.
Warning: 1 row (line 5): 'tools' is checked but not used in Self-Service training: the model sees only the messages. Fix: Do not expect the model to learn these tool definitions. For training a model to call tools, see https://attempts.ai/experts/.
```

### What the server cannot do yet

A workspace API key calls a deployed model and nothing else. Uploading a dataset, starting a training run, reading its status, deploying, stopping a deployment, billing and creating keys are done by a signed-in person in the [console](https://attempts.ai/console). `get_console_steps` gives your agent those steps so it can tell you exactly what to click; the server never claims a step happened. See [Use Attempts from a coding agent](https://attempts.ai/docs/agents/).

## Install

Requires Node.js 18 or later. The API key is needed only for `chat_with_deployment`; the other three tools work without an account.

Create a key under **API keys** in the [console](https://attempts.ai/console?view=keys). It is stored in your MCP client's config file, so keep that file private and revoke the key when you no longer need it.

### Claude Code

```bash
claude mcp add attempts --env ATTEMPTS_API_KEY=attempts_your_key -- npx -y github:attempts-ai/attempts-mcp
```

Without a key:

```bash
claude mcp add attempts -- npx -y github:attempts-ai/attempts-mcp
```

Add `--scope user` to use it in every project.

### Cursor

Add to `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):

```json
{
  "mcpServers": {
    "attempts": {
      "command": "npx",
      "args": ["-y", "github:attempts-ai/attempts-mcp"],
      "env": { "ATTEMPTS_API_KEY": "attempts_your_key" }
    }
  }
}
```

### Claude Desktop

Open **Settings → Developer → Edit Config** and add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "attempts": {
      "command": "npx",
      "args": ["-y", "github:attempts-ai/attempts-mcp"],
      "env": { "ATTEMPTS_API_KEY": "attempts_your_key" }
    }
  }
}
```

Restart Claude Desktop after saving.

## Example prompts

- "Validate `data/train.jsonl` for fine-tuning on Attempts and fix the rows that fail."
- "Check `data/train.jsonl` for JSON answers that would train as invalid JSON, and convert them to text."
- "How many training tokens is `data/train.jsonl` at 3 epochs?"
- "What do I do in the Attempts console to train on this file?"
- "Send these 20 test invoices to my deployment `dep-…` and compare the answers with the expected totals."

## Costs and safety

- `validate_dataset`, `estimate_training_tokens` and `get_console_steps` run locally and cost nothing.
- A deployment is charged for every hour it runs, from your prepaid credits, until you stop it in the console, whether or not it is called. It also stops by itself when your credits or your monthly spend limit cannot cover the next hour. Automatic top-up does not add credits for a running deployment, so buy enough for the hours you need first. Stop it when the work is done.
- Training rates are per model and live at [attempts.ai/models](https://attempts.ai/models/). The console shows the estimate before a run starts; it is a planning figure, not the charge.
- The server reads the key from `ATTEMPTS_API_KEY` and never prints it.

## Development

```bash
npm install
npm test        # builds, then runs the unit tests with mocked HTTP and a stdio start-up test
```

## License

MIT
