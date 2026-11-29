import path from 'node:path';
export function config(env=process.env){
 const keys=['PS5_PRIVATE_DIR','PS5_STATE_DIR','PS5_ART_DIR'];const paths=keys.map(k=>{if(!env[k]||!path.isAbsolute(env[k]))throw new Error('Configure absolute service paths');return path.resolve(env[k]);});
 const inside=(a,b)=>a===b||a.startsWith(b+path.sep);if(inside(paths[0],paths[1])||inside(paths[0],paths[2])||inside(paths[1],paths[0])||inside(paths[2],paths[0]))throw new Error('Keep authorization separate from display data');
 return {privateDir:paths[0],stateDir:paths[1],artDir:paths[2],mapFile:path.join(paths[2],'posters.json')};
}
