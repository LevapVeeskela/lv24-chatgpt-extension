import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
const exec=promisify(execFile);
export interface RepositoryState { root:string; branch:string; head:string; clean:boolean; github?:string; conflict:boolean; headFile?:string; refFile?:string }
export function validRepo(value:unknown):string|undefined{
  return typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_.-]+$/.test(value)&&!value.endsWith('/.')&&!value.endsWith('/..')?value:undefined;
}
export function parseGithubRemote(value:string):string|undefined{
  const url=value.trim();
  const match=url.match(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i);
  return validRepo(match?.[1]);
}
export function validBranch(value:unknown):value is string{
  return typeof value==='string'&&value.length>0&&value.length<=200&&!value.startsWith('-')&&!value.startsWith('/')&&!value.endsWith('/')&&!value.includes('..')&&!value.includes('//')&&!/[\s~^:?*\[\\\x00-\x1f]/.test(value);
}
export async function readRepository(cwd:string,configured:unknown,signal:AbortSignal):Promise<RepositoryState|undefined>{
  const git=async(args:string[])=> (await exec('git',['--no-optional-locks','-C',cwd,...args],{encoding:'utf8',timeout:3000,maxBuffer:1024*1024,windowsHide:true,signal,env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0'}})).stdout.trim();
  try{
    const root=await git(['rev-parse','--show-toplevel']);
    const branch=await git(['symbolic-ref','--quiet','--short','HEAD']);
    const head=await git(['rev-parse','--verify','HEAD']);
    if(!validBranch(branch)||!/^[0-9a-f]{40}$/.test(head))return undefined;
    const clean=!(await git(['status','--porcelain','--untracked-files=normal']));
    const rawOrigin=await git(['remote','get-url','origin']).catch(()=> '');
    signal.throwIfAborted();
    const origin=parseGithubRemote(rawOrigin);
    const mapping=validRepo(configured);
    const conflict=Boolean(configured&&!mapping || mapping&&rawOrigin&&(!origin||mapping.toLowerCase()!==origin.toLowerCase()));
    const dotgit=path.join(root,'.git');
    const headFile=path.join(dotgit,'HEAD'),refFile=path.join(dotgit,'refs','heads',...branch.split('/'));
    const readSmall=async(file:string,expected:string)=>{
      try{const stat=await fs.lstat(file);return stat.isFile()&&stat.size<=256&&(await fs.readFile(file,'utf8')).trim()===expected?file:undefined;}catch{return undefined;}
    };
    // Worktrees / packed refs are deliberately not guessed.
    const headPath=await readSmall(headFile,'ref: refs/heads/'+branch);
    const refPath=headPath?await readSmall(refFile,head):undefined;
    return {root,branch,head,clean,github:conflict?undefined:mapping??origin,conflict,headFile:headPath,refFile:refPath};
  }catch(error){if(signal.aborted)throw error;return undefined;}
}
