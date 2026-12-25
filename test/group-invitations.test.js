const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {once}=require('node:events');
const {HttpClient}=require('../src/core/httpClient');
const {MessagingModule}=require('../src/modules/Messaging');
const {OidcModule}=require('../src/modules/Oidc');

test('group invitations and the OAuth client lookup use their routes', {timeout:15000}, async () => {
 const received=[];
 const server=http.createServer((req,res)=>{
  received.push(req.method+' '+req.url);
  res.writeHead(200,{'Content-Type':'application/json','Connection':'close'});res.end('{"isError":false,"result":true}');
 });
 try {
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const client=new HttpClient({baseUrl:'http://127.0.0.1:'+server.address().port});
  const messaging=new MessagingModule(client);
  await messaging.groupInvitations();
  await messaging.acceptGroupInvitation({conversationId:'6bf56398-6aa1-4f22-b01b-42cf941b8d38'});
  await messaging.declineGroupInvitation({conversationId:'6bf56398-6aa1-4f22-b01b-42cf941b8d38'});
  await new OidcModule(client).authorizeClient({client_id:'app',redirect_uri:'https://app.example/cb'});
  assert.deepEqual(received,[
   'GET /api/messaging/groups/invitations',
   'POST /api/messaging/groups/6bf56398-6aa1-4f22-b01b-42cf941b8d38/accept',
   'POST /api/messaging/groups/6bf56398-6aa1-4f22-b01b-42cf941b8d38/decline',
   'GET /oauth/authorize/client?client_id=app&redirect_uri=https%3A%2F%2Fapp.example%2Fcb',
  ]);
 } finally { server.closeAllConnections();await new Promise(resolve=>server.close(resolve)); }
});
