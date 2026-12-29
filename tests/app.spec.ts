import {test,expect,_electron} from "@playwright/test"
test("desktop",async()=>{const app=await _electron.launch({executablePath:process.env.LUBAN_EXE,args:process.env.LUBAN_EXE?[]:["."]});try{await expect((await app.firstWindow()).locator("h1")).toBeVisible()}finally{await app.close()}})
