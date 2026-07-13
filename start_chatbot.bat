@echo off
cd /d "%~dp0"
echo Starting BCATS chatbot...
echo If testing locally, create api_key.local.txt and paste your NVIDIA key into it.
node server.js
pause
