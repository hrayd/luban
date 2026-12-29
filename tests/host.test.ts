import {test,expect} from "vitest"
import {server} from "../apps/host/server.js"
test("host",async()=>{const api=server();expect((await api.inject("/")).json()).toEqual({ready:true});await api.close()})
