@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0..\..\Luban.exe" "%~dp0..\app.asar\dist\cli\main.cjs" %*
