// Offline comparison. No LMS requests, teacher or student records.
import { performance } from 'node:perf_hooks';
import client from '../../extension/lmsApiClient.js';
import queries from '../../extension/lmsQueries.js';
globalThis.LMS_GRAPHQL_QUERIES=queries;
const db={mindx_lms_jwt_session:{token:'mock',teacherId:'T',userId:'A',profileResolved:true}};
const area={get:async()=>db,set:async o=>Object.assign(db,structuredClone(o))};
globalThis.chrome={storage:{session:area,local:area}};
let calls=0;
globalThis.fetch=async(_,options)=>{
  calls++;
  await new Promise(resolve=>setTimeout(resolve,30));
  const {variables:{id}}=JSON.parse(options.body);
  const slots=Array.from({length:14},(_,index)=>({index,date:new Date(2026,11,index+1).toISOString(),summary:id,studentAttendance:[],teachers:[{teacher:{id:'T'},role:{shortName:'LEC'}}]}));
  return {ok:true,json:async()=>({data:{classesById:{id,name:id,status:'RUNNING',slots}}})};
};
const start=performance.now();
const ui=await client.selectClassAndScanSessions('A');
const ids=Array.from({length:9},(_,i)=>'B'+i);
const read=id=>client.selectClassAndScanSessions(id,null,{readOnly:true});
if(client.readClassBatch) await client.readClassBatch(ids);
else for(const id of ids) await read(id);
const context=await client.getCachedSessionsFromContext();
const elapsed=Math.round(performance.now()-start);
const query=queries.GET_CLASSES_QUERY.split('studentAttendance {').pop().split('status')[0];
const records=Array.from({length:9*14*10},(_,id)=>{
  const student={id};
  for(const [k,v] of Object.entries({fullName:'Demo Student',email:'example@example.org',phoneNumber:'0000000000',gender:'OTHER',imageUrl:'https://example.org/image.png'}))
    if(query.includes(k)) student[k]=v;
  return {student,status:'ATTENDED',comment:'Example comment'};
});
console.log({selected:ui.context.classId,after:context.sessions[0].summary,calls,elapsed,attendanceBytes:Buffer.byteLength(JSON.stringify(records))});
