/** Offline deployment preflight. Never opens ports or sends requests to model/Agent services. */
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseOptions} from './cli.js';
import {ReviewedClipCatalogue} from '../adapters/clip-catalogue.js';
import {HttpAgentAdapter} from '../adapters/http-agent.js';
import * as asr from '../settings/asr-config.js';
import * as tts from '../settings/tts-config.js';

export async function inspectLocalDeployment(options = {}) {
  const checks=[];
  const add=(id,status,message)=>checks.push({id,status,message});
  const major=Number(process.versions.node.split('.')[0]);
  add('runtime',major>=20?'pass':'fail',major>=20?'Node.js 版本满足要求。':'需要 Node.js 20 或更高版本。');
  let catalogue;
  try{
    catalogue=new ReviewedClipCatalogue(options);
    await catalogue.authorize(catalogue.defaultClipId('speaking'),{emotion_tag:'neutral',gaze_variant:'look_visitor',camera_direction:'front'});
    // Check bytes for every currently approved clip, not just the speaking default.
    for(const id of catalogue.approvedClipIds())await catalogue.authorize(id);
    add('avatar','pass','已审核素材、有效期、文件完整性和默认说话语义检查通过。');
  }catch{catalogue=null;add('avatar','fail','素材检查失败，请检查目录、审核授权、有效期、默认说话素材和文件哈希。');}
  if(options.mockAgent===true&&!options.agentOrigin){
    add('agent','warn','正在使用固定测试回答；正式使用需接入 Agent 服务和 Resolver 会话。');
  }else if(options.mockAgent || !options.agentOrigin){
    add('agent','fail','请选择明确的 Agent 模式，测试模式与服务地址不能同时指定。');
  }else{
    try{
      if(typeof options.sessionId!=='string'||!options.sessionId.trim())throw Error('session');
      new HttpAgentAdapter({baseUrl:options.agentOrigin,apiKey:options.apiKey});
      add('agent','pass','Agent 地址、环境变量凭据格式和会话标识已配置；服务连通性及会话存在性尚未验证。');
    }catch{add('agent','fail','Agent 配置无效，请检查服务地址、MUSEUM_AGENT_API_KEY 和 Resolver 会话标识。');}
  }
  for(const [id,module,path] of [['asr',asr,options.asrConfigPath],['tts',tts,options.ttsConfigPath]]){
    if(!path){add(id,'warn',id==='asr'?'未配置真实语音识别，当前只能模拟文字输入。':'未配置真实语音输出，当前没有合成语音播放。');continue;}
    try{
      module.providerFromConfig(await module.loadConfig(path));
      add(id,'pass',`${id.toUpperCase()} 本机私有配置、服务地址、模型及密钥格式检查通过；权限和额度尚未验证。`);
    }catch{add(id,'fail',`${id.toUpperCase()} 配置不可用，请检查文件权限、服务地址、模型及密钥。`);}
  }
  const configured=checks.every(check=>check.status!=='fail');
  return {schema:'museum-local-preflight/0.1',configured,voiceConfigured:configured&&checks.every(check=>check.status==='pass'),
    networkRequests:0,checks,acceptance:{cloud:'pending',resolverSession:'pending',browserAudioVideo:'pending',physicalDevices:'pending',productionContent:'pending'}};
}
export async function runDoctor({args=process.argv.slice(2),env=process.env,output=process.stdout}={}){
  let report;
  try{const options=parseOptions(args,env);if(options.help){output.write('本机交付预检：npm run local:check -- <与 local 相同的配置参数>\n只读取本机配置和审核素材，不调用模型，不启动服务。\n');return 0;}report=await inspectLocalDeployment(options);}
  catch{output.write(JSON.stringify({schema:'museum-local-preflight/0.1',configured:false,error:'参数无效，请指定素材目录和明确的 Agent 模式。'})+'\n');return 1;}
  output.write(JSON.stringify(report,null,2)+'\n');return report.configured?0:1;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))process.exitCode=await runDoctor();
