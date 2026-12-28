const RECIPIENTS = new Set(['saged@originpointeg.com', 'shado@originpointeg.com']);
export async function dispatch(env, enquiryId) {
 const now = Math.floor(Date.now()/1000);
 const filter = enquiryId ? ' AND enquiry_id = ?' : '';
 const query=env.VISITS.prepare(`SELECT enquiry_id, recipient FROM email_notifications WHERE sent_at IS NULL AND next_attempt_at <= ? AND claimed_until <= ?${filter} ORDER BY next_attempt_at LIMIT 20`);
 const {results}=await (enquiryId?query.bind(now,now,enquiryId):query.bind(now,now)).all();
 let accepted=0;
 for(const item of results) {
  if(!RECIPIENTS.has(item.recipient)) continue;
  const claim=await env.VISITS.prepare(`UPDATE email_notifications SET claimed_until=?, attempts=attempts+1 WHERE enquiry_id=? AND recipient=? AND sent_at IS NULL AND claimed_until<=? RETURNING attempts`)
    .bind(now+120,item.enquiry_id,item.recipient,now).first();
  if(!claim) continue;
  try {
   const enquiry=await env.VISITS.prepare('SELECT name,email,stage,message,created_at FROM enquiries WHERE id=?').bind(item.enquiry_id).first();
   if(!enquiry) throw Object.assign(new Error('Enquiry unavailable'),{code:'MISSING_ENQUIRY'});
   const response=await env.EMAIL.send({
    from:'notifications@originpointeg.com', to:item.recipient,
    replyTo:enquiry.email,
    subject:'New OriginPoint enquiry',
    text:`A new enquiry was received through originpointeg.com.\n\nName: ${enquiry.name}\nEmail: ${enquiry.email}\nStage: ${enquiry.stage}\nReceived: ${enquiry.created_at}\n\n${enquiry.message}\n\nView the private inbox: https://originpointeg.com/admin\nReference: ${item.enquiry_id}`
   });
   await env.VISITS.prepare('UPDATE email_notifications SET sent_at=?, message_id=?, claimed_until=0, last_error=NULL WHERE enquiry_id=? AND recipient=?')
    .bind(new Date().toISOString(),response.messageId||null,item.enquiry_id,item.recipient).run();
   accepted++;
  }catch(error){
   // Keep only an error code, never the message body or visitor contact details.
   const code=typeof error.code==='string'?error.code.slice(0,80):'DELIVERY_UNAVAILABLE';
   await env.VISITS.prepare('UPDATE email_notifications SET claimed_until=0, next_attempt_at=?, last_error=? WHERE enquiry_id=? AND recipient=?')
    .bind(now+Math.min(3600,60*2**Math.min(claim.attempts,6)),code,item.enquiry_id,item.recipient).run();
  }
 }
 return {accepted};
}
export default {
 async fetch(request,env) {
  if(request.method!=='POST'||new URL(request.url).pathname!=='/dispatch') return new Response('Not found',{status:404});
  const text=await request.text();
  if(text.length>100) return new Response('Bad request',{status:400});
  let id;try{id=JSON.parse(text).id;}catch{return new Response('Bad request',{status:400});}
  if(!/^[0-9a-f-]{36}$/.test(id||''))return new Response('Bad request',{status:400});
  return Response.json(await dispatch(env,id));
 },
 async scheduled(_event,env){await dispatch(env);}
};
