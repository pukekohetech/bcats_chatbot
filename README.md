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
