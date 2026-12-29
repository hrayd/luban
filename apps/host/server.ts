import Fastify from "fastify"
import type {Health} from "../../packages/protocol/index.js"
export function server(){
const api=Fastify()
api.get("/",():Health=>({ready:true}))
return api
}
