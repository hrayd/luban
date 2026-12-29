import {app,BrowserWindow} from "electron"
app.whenReady().then(()=>new BrowserWindow().loadFile("dist/web/index.html"))
