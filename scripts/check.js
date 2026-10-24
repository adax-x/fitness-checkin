const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
let count=0
function walk(dir) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    if(['.git','node_modules'].includes(entry.name))continue
    const file=path.join(dir,entry.name)
    if(entry.isDirectory())walk(file)
    else if(file.endsWith('.js')){new vm.Script(fs.readFileSync(file,'utf8'),{filename:file});count++}
    else if(file.endsWith('.json'))JSON.parse(fs.readFileSync(file,'utf8'))
  }
}
walk('.')
console.log('JavaScript syntax and JSON validation passed:',count,'scripts')
