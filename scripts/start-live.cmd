@echo off
rem Starts Zero2Hero live (server + Cloudflare tunnel). Used by the Windows auto-start task in docs/DEPLOY.md.
cd /d "%~dp0.."
if not exist data mkdir data
node scripts\public.mjs >> data\live.log 2>&1
