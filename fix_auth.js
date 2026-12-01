let fs=require('fs');
let s=fs.readFileSync('server.js','utf8');
s=s.replace(/if\(d\.password!==SITE_PASS\)/,"let p=d.password||d.sitePass||''; if(p!==SITE_PASS)");
s=s.replace(/room\.roomPass && room\.roomPass!==data\.password/,"room.roomPass && room.roomPass!==(data.password||data.roomPass||'')");
fs.writeFileSync('server.js',s);
console.log('fixed');
