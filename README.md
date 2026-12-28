# BCATS Building Chatbot - Render Ready

This is a clean full-page chatbot app for a BCATS building course.

It uses:
- Node.js built-in `http` server
- NVIDIA chat completions endpoint
- `google/diffusiongemma-26b-a4b-it`
- `knowledge_base.txt`
- optional internet search before answering

## Important

Do not hardcode your NVIDIA key when deploying online.
This project expects the key to be set as an environment variable:

```text
NVIDIA_API_KEY=nvapi-your-key-here
```

## Run locally

Use Node.js 20 or newer. Run commands from the repository root. The server listens on all network interfaces and uses port 8787 unless you set `PORT`. Use a trusted network for local testing.

Keep the key out of Git. If you use the local file option, add `/api_key.local.txt` to `.git/info/exclude` before creating the file.

Option 1: use a local key file.

1. Copy `api_key.local.example.txt`.
2. Rename the copy to `api_key.local.txt`.
3. Paste your NVIDIA key into that file.
4. Run:

```bash
node server.js
```

5. Open:

```text
http://localhost:8787
```

Option 2: use an environment variable.

PowerShell:

```powershell
$env:NVIDIA_API_KEY="nvapi-your-key-here"
node server.js
```

## Verify the server

Run `npm start` if the server is not already running. Open [the health endpoint](http://localhost:8787/api/health) and check `ok`, `model` and `hasNvidiaApiKey`. A detected key still needs a successful model request to confirm it works. Try a question about [the course material](knowledge_base.txt) with internet search disabled, then test search separately. Keep private student information out of test prompts.

## Deploy to Render

1. Upload this project to a GitHub repository.
2. Do not upload `api_key.local.txt`.
3. Create a new Render Web Service from the repository.
4. Use:

```text
Build Command: npm install
Start Command: node server.js
```

5. Add environment variable:

```text
NVIDIA_API_KEY = nvapi-your-key-here
```

6. Deploy, then open the Render URL.

## Files

```text
server.js
package.json
render.yaml
knowledge_base.txt
public/index.html
public/styles.css
public/app.js
```
