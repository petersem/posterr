// Synthetic, credential-free state generator. Does not contact Sony.
import path from 'node:path';
import {publish} from './state.mjs';
const dir=path.resolve('.runtime/state');
const scenes={game:{state:'active',game:{id:'DEMO_GAME',title:'Example game',platform:'PS5'}},home:{state:'idle',game:null},offline:{state:'idle',game:null},error:{state:'unavailable',game:null}};
const scene=process.argv[2]||'game';if(!Object.hasOwn(scenes,scene))throw new Error('Choose game, home, offline or error');await publish(dir,scenes[scene],null);process.stdout.write('Synthetic '+scene+' state written locally. No Sony access.\n');
