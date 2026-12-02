const express=require('express');
const http=require('http');
const {Server}=require('socket.io');
const path=require('path');
const app=express();
const server=http.createServer(app);
const io=new Server(server,{cors:{origin:"*"}});
const PORT=process.env.PORT||8000;
const SITE_PASS=process.env.SITE_PASS||'rang2026';
app.use(express.static(path.join(__dirname,'public')));
const suits=['♠','♥','♦','♣'];
const vals=['A','K','Q','J','10','9','8','7','6','5','4','3','2'];
const order={'A':14,'K':13,'Q':12,'J':11,'10':10,'9':9,'8':8,'7':7,'6':6,'5':5,'4':4,'3':3,'2':2};
let rooms={};
// --- PERMANENT PASSWORD ROOMS (only these 2) ---
rooms['bilal-lounge'] = {
  id:'bilal-lounge',
  name:"Bilal' Lounge",
  password:'bodla',
  hasPassword:true,
  maxHumans:4,
  allowSpectators:true,
  inviteToken:'BILAL',
  seats:[null,null,null,null],
  spectators:[],
  queue:[],
  game:null,
  created:Date.now(),
  isCustom:true
};
rooms['c8'] = {
  id:'c8',
  name:'C8',
  password:'friends',
  hasPassword:true,
  maxHumans:4,
  allowSpectators:true,
  inviteToken:'C8FRIEND',
  seats:[null,null,null,null],
  spectators:[],
  queue:[],
  game:null,
  created:Date.now(),
  isCustom:true
};
function ensurePresetGames(){
  for(let id of ['bilal-lounge','c8']){
    if(rooms[id] && !rooms[id].game) resetGame(rooms[id]);
  }
}
ensurePresetGames();

function LOG(m){console.log(new Date().toISOString(),m);}
function makeId(){return Math.random().toString(36).substring(2,8).toUpperCase();}
const RangRules=Object.freeze({
cardKey(c){return c.s+'_'+c.o;},
teamOf(p){return p%2===0?0:1;},
getTrickWinner(plays,rangSuit){
 if(!plays.length) return null;
 const led=plays[0].c.s; let best=plays[0];
 for(const pl of plays){const c=pl.c,b=best.c;if(c.s===rangSuit && b.s!==rangSuit) best=pl; else if(c.s===rangSuit && b.s===rangSuit && c.o>b.o) best=pl; else if(b.s!==rangSuit && c.s===led && c.o>b.o) best=pl;}return best;},
getNextChooser(cur,scores){const team=cur%2===0?0:1,opp=1-team;if(scores[team]===13 && scores[opp]===0) return (cur+2)%4;if(scores[team]>scores[opp]) return cur;return (cur+3)%4;},
isScoringLead({leadNo,firstDone,pending}){if(leadNo===13) return true;return firstDone ? pending>=1 : pending>=2;},
requiredPending({leadNo,firstDone}){if(leadNo===13) return 1;return firstDone?2:3;}
});
function createRoom(name,maxHumans=4,isCustom=false,ownerId=null,allowSpectators=true){
let id=makeId();
let room={id,name:name||('Room '+id),maxHumans,inviteToken:makeId().slice(0,4),seats:[null,null,null,null],spectators:[],queue:[],game:null,created:Date.now()};
resetGame(room);
room.isCustom=isCustom; room.ownerId=ownerId; room.allowSpectators=allowSpectators; room.hasPassword=false; rooms[id]=room;
return room;
}
function resetGame(room){
let deck=[];for(let s of suits) for(let v of vals) deck.push({t:v+s,s:s,o:order[v]});
deck.sort(()=>Math.random()-0.5);
let hands=[[],[],[],[]];
let chooser=room.game?RangRules.getNextChooser(room.game.chooser,room.game.teamScore):Math.floor(Math.random()*4);
// NEW DEAL: chooser gets 5, others get 13 instantly, 8 remain for chooser after rang pick
let p=0;
for(let i=0;i<4;i++){
  if(i===chooser){
    hands[i]=deck.slice(p,p+5);
    p+=5;
  }else{
    hands[i]=deck.slice(p,p+13);
    p+=13;
  }
}
let undealt=deck.slice(p); // 8 cards for chooser
room.game={hands,undealtDeck:undealt,rang:'?',chooser,turn:chooser,leadNo:1,leadOwner:chooser,pending:0,firstDone:false,teamScore:[0,0],trick:[],lastTrick:[],gameOver:false,msg:`P${chooser} chooses Rang - 5 cards`,lastActivity:Date.now(),turnStart:Date.now(),rangChooserName:null,cardHistory:[],knownVoids:[new Set(),new Set(),new Set(),new Set()],aceScoringLeadBlocked:[false,false,false,false],lastScoringWinner:-1,lastScoringLeadNo:0,lastTrickWinner:chooser};
}
function dealRemaining(room){
let g=room.game;
// Give remaining 8 cards only to chooser
if(g.undealtDeck && g.undealtDeck.length>0){
  g.hands[g.chooser].push(...g.undealtDeck);
}
g.undealtDeck=[];
g.hands.forEach(h=>h.sort((a,b)=>suits.indexOf(a.s)-suits.indexOf(b.s)||b.o-a.o));
g.turn=g.leadOwner;g.lastActivity=Date.now();g.turnStart=Date.now();
}
function getStateForRoom(room){
let g=room.game;
return {roomId:room.id,roomName:room.name,rang:g.rang,rangChooser:g.rangChooserName||`P${g.chooser}`,chooser:g.chooser,turn:g.turn,leadNo:g.leadNo,leadOwner:g.leadOwner,pending:g.pending,firstDone:g.firstDone,teamScore:g.teamScore,trick:g.trick,lastTrick:g.lastTrick,gameOver:g.gameOver,msg:g.msg,hands:g.hands,seats:room.seats.map(s=> s?{name:s.name,isBot:!!s.isBot,takenOver:!!s.takenOver,disconnected:!!s.disconnectedAt,playerId:s.playerId}:null),queue:room.queue.map(q=>q.name)};
}
function broadcastGameState(room){
if(!room||!room.game) return;
for(let i=0;i<4;i++){let s=room.seats[i];if(s && s.socketId){let st=getStateForRoom(room); st.yourSeat=i;io.to(s.socketId).emit('gameState',st);}}
room.spectators.forEach(sp=>{if(sp.socketId){let st=getStateForRoom(room); st.yourSeat=null;io.to(sp.socketId).emit('gameState',st);}});
}
function isSeatBot(room,idx){let s=room.seats[idx];if(!s) return true;if(s.isBot) return true;if(s.takenOver) return true;if(s.disconnectedAt) return true;return false;}
function hasHuman(room){return room.seats.some(s=>s&&!s.isBot&&!s.takenOver&&!s.disconnectedAt);}
function getUnseenCards(room,observer=null){let g=room.game;let played=new Set(g.cardHistory.map(h=>h.card.s+'_'+h.card.o));let unseen=[];for(let s of suits){for(let v of vals){let key=s+'_'+order[v];if(played.has(key)) continue;let card={t:v+s,s:s,o:order[v]};if(observer!==null && g.hands[observer] && g.hands[observer].some(c=>c.s===s && c.o===order[v])) continue;unseen.push(card);}}return unseen;}
function inferOpponentCards(room,observer,sampleCount=500){let g=room.game;let unseen=getUnseenCards(room,observer);let players=[0,1,2,3].filter(q=>q!==observer);let totalNeeded=players.reduce((n,q)=>n+g.hands[q].length,0);if(totalNeeded!==unseen.length || !unseen.length){return {players:players,samples:[],probabilities:{}};}let samples=[];let ownership={};unseen.forEach(c=>ownership[c.s+'_'+c.o]={});let attempts=0;let maxAttempts=sampleCount*80;while(samples.length<sampleCount && attempts<maxAttempts){attempts++;let shuffled=[...unseen];for(let i=shuffled.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}let allocation={};let offset=0;let valid=true;for(let q of players){let count=g.hands[q].length;let cards=shuffled.slice(offset,offset+count);offset+=count;if(cards.some(c=>g.knownVoids[q].has(c.s))){valid=false;break;}allocation[q]=cards;}if(!valid) continue;samples.push(allocation);for(let q of players){for(let c of allocation[q]){let key=c.s+'_'+c.o;ownership[key][q]=(ownership[key][q]||0)+1;}}}let probabilities={};let divisor=samples.length||1;Object.keys(ownership).forEach(key=>{probabilities[key]={};players.forEach(q=>{probabilities[key][q]=(ownership[key][q]||0)/divisor;});});return {players:players,samples:samples,probabilities:probabilities};}
function getWin(room,plays){return RangRules.getTrickWinner(plays,room.game.rang);}
function isScoringLeadAvailable(room){let g=room.game;return RangRules.isScoringLead({leadNo:g.leadNo,firstDone:g.firstDone,pending:g.pending});}
function forwardCardCost(c,room){let rang=room.game.rang;let rankCost=(c.o-2)*0.045;let rangCost=c.s===rang?(0.85+(c.o-2)*0.025):0;return rankCost+rangCost;}
function forwardWeakest(cards,room){return [...cards].sort((a,b)=>forwardCardCost(a,room)-forwardCardCost(b,room))[0]||null;}
function forwardHandPower(cards,room){if(!cards || !cards.length) return 0;let power=0;let rang=room.game.rang;for(let su of suits){let cs=cards.filter(c=>c.s===su).sort((a,b)=>b.o-a.o);if(cs.length){power+=Math.max(0,(cs[0].o-8)/6);if(cs.length>1 && cs[0].o>=13 && cs[1].o>=12) power+=0.35;}}power+=cards.filter(c=>c.s===rang).length*0.22;return power;}
function chooseForwardSampleResponse(room,q,cards,simTrick){let led=simTrick[0].c.s;let follows=cards.some(c=>c.s===led);let legal=follows?cards.filter(c=>c.s===led):cards;if(!legal.length) return null;let current=RangRules.getTrickWinner(simTrick,room.game.rang);let partnerWinning=current.p%2===q%2;if(partnerWinning){if(!follows){let ordinary=legal.filter(c=>c.s!==room.game.rang);return forwardWeakest(ordinary.length?ordinary:legal,room);}return forwardWeakest(legal,room);}let winners=legal.filter(c=>RangRules.getTrickWinner([...simTrick,{p:q,c:c}],room.game.rang).p===q);if(winners.length){let cheapest=forwardWeakest(winners,room);if(isScoringLeadAvailable(room) || forwardCardCost(cheapest,room)<=0.72){return cheapest;}}if(!follows){let ordinary=legal.filter(c=>c.s!==room.game.rang);return forwardWeakest(ordinary.length?ordinary:legal,room);}return forwardWeakest(legal,room);}
function chooseForwardLookingCard(room,p,playable,inference){if(!playable || playable.length<2 || !inference || !inference.samples.length) return null;let g=room.game;let team=p%2;let scoringNow=g.leadNo===13 || (g.pending+1 >= (g.firstDone?2:3));let scoreWeight=1.0;let best=null,bestValue=-Infinity;for(let candidate of playable){let total=0,valid=0;for(let allocation of inference.samples){let simTrick=g.trick.map(x=>({p:x.p,c:x.c}));simTrick.push({p:p,c:candidate});let sampleHands={};for(let q of inference.players) sampleHands[q]=[...(allocation[q]||[])];let responseCards={};for(let step=1;step<=3-g.trick.length;step++){let q=(p+step)%4;let response=chooseForwardSampleResponse(room,q,sampleHands[q],simTrick);if(!response) continue;responseCards[q]=response;simTrick.push({p:q,c:response});let ri=sampleHands[q].indexOf(response);if(ri>=0) sampleHands[q].splice(ri,1);}if(simTrick.length!==4) continue;let winner=RangRules.getTrickWinner(simTrick,g.rang);let ownWin=winner.p%2===team;let trickWinValue=scoringNow?0.20:0.08;let value=ownWin?trickWinValue:-trickWinValue;for(let q of Object.keys(responseCards).map(Number)){let spent=responseCards[q];if(spent.o>=12){let spendValue=(scoringNow?0.18:0.75)+(spent.s===g.rang?0.25:0);value+=(q%2!==team?spendValue:-spendValue*0.72);}}let leadOwnerWins=winner.p===g.leadOwner;if(leadOwnerWins && scoringNow){let points=g.pending+1;let scoringTeam=g.leadOwner%2;value+=(scoringTeam===team?1:-1)*scoreWeight*points;}else if(leadOwnerWins){value+=(g.leadOwner%2===team?0.65:-0.65);}let winningHand=winner.p===p ? g.hands[p].filter(c=>c!==candidate) : (sampleHands[winner.p]||[]);let nextPower=forwardHandPower(winningHand,room);value+=(ownWin?1:-1)*0.28*nextPower;value-=forwardCardCost(candidate,room)*0.62;value+=Math.max(0,10-candidate.o)*0.025;if(candidate.s!==g.rang && g.hands[p].filter(c=>c.s===candidate.s).length===1){value+=0.22;}total+=value;valid++;}if(!valid) continue;let avg=total/valid;if(candidate.s!==g.rang && g.knownVoids[(p+1)%4].has(candidate.s)) avg-=0.12;if(avg>bestValue){bestValue=avg;best=candidate;}}return best;}
function getAcePressureLead(room,cards,p,inference){let g=room.game;let historyAces=new Set(g.cardHistory.filter(h=>h.card.o===14).map(h=>h.card.s));let historyKings=new Set(g.cardHistory.filter(h=>h.card.o===13).map(h=>h.card.s));let best=null,bestProbability=0.30;for(let suit of suits){let king=cards.find(c=>c.s===suit && c.o===13);let queen=cards.find(c=>c.s===suit && c.o===12);let pressureCard=king&&queen?king:(queen&&historyKings.has(suit)?queen:null);if(!pressureCard || historyAces.has(suit)) continue;if(cards.some(c=>c.s===suit && c.o===14)) continue;let probs=inference && inference.probabilities[suit+'_14'];if(!probs) continue;let opponentProbability=0;for(let q of [0,1,2,3]) if(q%2!==p%2) opponentProbability+=probs[q]||0;if(opponentProbability>bestProbability){bestProbability=opponentProbability;best=pressureCard;}}return best;}
function getMiddleLeadToDrawOpponentTop(room,cards,p,inference){let best=null,bestScore=-1;if(!inference || !inference.samples.length) return null;let g=room.game;let unseenAll=getUnseenCards(room,p);for(let suit of suits){let middle=cards.filter(c=>c.s===suit && c.o>=7 && c.o<=11);if(!middle.length) continue;let unseen=unseenAll.filter(c=>c.s===suit);if(!unseen.length) continue;let top=Math.max(...unseen.map(c=>c.o));let probs=inference.probabilities[suit+'_'+top]||{};let opponentProbability=0;for(let q of [0,1,2,3]) if(q%2!==p%2) opponentProbability+=probs[q]||0;if(opponentProbability<=0.05) continue;let card=[...middle].sort((a,b)=>Math.abs(a.o-9)-Math.abs(b.o-9))[0];let score=opponentProbability*100-Math.abs(card.o-9);if(score>bestScore){bestScore=score;best=card;}}return best;}
function getWeakestOrdinaryOpening(room,cards){let g=room.game;let ordinary=cards.filter(c=>c.s!==g.rang);let available=suits.filter(s=>s!==g.rang && ordinary.some(c=>c.s===s));let withoutAce=available.filter(s=>!ordinary.some(c=>c.s===s && c.o===14));let candidates=withoutAce.length?withoutAce:available;if(!candidates.length) return null;let count={};candidates.forEach(s=>count[s]=ordinary.filter(c=>c.s===s).length);let chosen=[...candidates].sort((a,b)=>{let highA=ordinary.filter(c=>c.s===a && c.o>=12).length;let highB=ordinary.filter(c=>c.s===b && c.o>=12).length;return count[a]-count[b] || highA-highB || suits.indexOf(a)-suits.indexOf(b);})[0];return ordinary.filter(c=>c.s===chosen).sort((a,b)=>a.o-b.o)[0]||null;}
function botPlay(room){
let g=room.game;if(!g || g.rang==='?') return;if(g.trick.length==4){endTrick(room);return;}
let p=g.turn;let seat=room.seats[p];
let isHumanActive = seat && !seat.isBot && !seat.takenOver && !seat.disconnectedAt;
if(isHumanActive){
 let idle=Date.now()-g.turnStart;
 if(idle<30000) return;
 LOG(`30s takeover P${p} ${room.id} -> bot instant`);
 seat.takenOver=true;
 io.to(room.id).emit('botTakeover',{seat:p,name:seat.name});
}
let inference=inferOpponentCards(room,p,500);
let leadSuit=g.trick.length?g.trick[0].c.s:null;let hasLead=leadSuit?g.hands[p].some(c=>c.s==leadSuit):false;let playable=hasLead?g.hands[p].filter(c=>c.s==leadSuit):g.hands[p];
if(leadSuit && !hasLead){let currentWin=getWin(room,g.trick);let partnerIsWinning=currentWin.p%2===p%2;let rangCards=[...playable].filter(c=>c.s===g.rang).sort((a,b)=>a.o-b.o);let nonRangDiscards=[...playable].filter(c=>c.s!==g.rang).sort((a,b)=>a.o-b.o);if(partnerIsWinning){let discard=nonRangDiscards[0]||rangCards[0]||playable[0];playCardInternal(room,p,g.hands[p].indexOf(discard),'bot discard partner win');return;}let winningCut=rangCards.find(c=> getWin(room,[...g.trick,{p:p,c:c}]).p===p );if(winningCut){playCardInternal(room,p,g.hands[p].indexOf(winningCut),'bot winning cut');return;}let discard=nonRangDiscards[0]||rangCards[0]||playable[0];playCardInternal(room,p,g.hands[p].indexOf(discard),'bot discard no win');return;}
if(g.trick.length){let forwardChoice=chooseForwardLookingCard(room,p,playable,inference);if(forwardChoice){playCardInternal(room,p,g.hands[p].indexOf(forwardChoice),'forward');return;}}
let currentWin=g.trick.length?getWin(room,g.trick):null;let partnerIsWinning=currentWin?currentWin.p%2==p%2:false;
if(partnerIsWinning && currentWin && currentWin.p!=p){let low=[...playable].sort((a,b)=>a.o-b.o)[0];playCardInternal(room,p,g.hands[p].indexOf(low),'protect partner');return;}
if(currentWin){let winners=playable.filter(c=>{let test=[...g.trick,{p:p,c:c}];return getWin(room,test).p==p;}).sort((a,b)=>a.o-b.o);if(winners.length){playCardInternal(room,p,g.hands[p].indexOf(winners[0]),'overtake smallest');return;}}
if(g.trick.length===0){let all=[...g.hands[p]];if(g.leadNo<12 && isScoringLeadAvailable(room) && g.aceScoringLeadBlocked[p]){all=all.filter(c=>c.o!==14);}if(g.lastScoringWinner===p && g.lastScoringLeadNo===g.leadNo-1 && g.pending===0){let unseenForLead=getUnseenCards(room,p);let protectedSuits=new Set();for(let suit of suits){let ownSuit=g.hands[p].filter(c=>c.s===suit);if(!ownSuit.length) continue;let ownHighest=Math.max(...ownSuit.map(c=>c.o));let otherHighest=Math.max(-Infinity,...unseenForLead.filter(c=>c.s===suit).map(c=>c.o));if(ownHighest>otherHighest) protectedSuits.add(suit);}let unprotected=g.hands[p].filter(c=>!protectedSuits.has(c.s));if(unprotected.length){let allowed=all.filter(c=>!protectedSuits.has(c.s));all=allowed.length?allowed:unprotected;}}let cnt={};suits.forEach(s=>cnt[s]=0);all.forEach(c=>cnt[c.s]++);let unseen=getUnseenCards(room,p);let threats=c=>unseen.filter(x=>x.s===c.s && x.o>c.o).length;let voidRisk=s=>{let opponents=[(p+1)%4,(p+3)%4];return opponents.filter(q=>g.knownVoids[q].has(s)).length;};let pickMiddle=cards=>[...cards].sort((a,b)=>{let sa=a.o*2-threats(a)*3-voidRisk(a.s)*6+Math.min(cnt[a.s],4);let sb=b.o*2-threats(b)*3-voidRisk(b.s)*6+Math.min(cnt[b.s],4);return sb-sa || b.o-a.o;})[0];let isChooser=(p===g.chooser);let hasAce=all.some(c=>c.s===g.rang && c.o===14);let hasKing=all.some(c=>c.s===g.rang && c.o===13);let hasQueen=all.some(c=>c.s===g.rang && c.o===12);let rangCards=all.filter(c=>c.s===g.rang);let scoringLead=isScoringLeadAvailable(room);if(isChooser && g.leadNo===1 && !hasAce){if(hasKing && hasQueen){let ordinary=getWeakestOrdinaryOpening(room,all);if(ordinary){playCardInternal(room,p,g.hands[p].indexOf(ordinary),'chooser KQ ordinary');return;}}else{let medium=rangCards.filter(c=>c.o>=7 && c.o<=9).sort((a,b)=>b.o-a.o)[0];if(medium){playCardInternal(room,p,g.hands[p].indexOf(medium),'chooser medium');return;}let lower=rangCards.filter(c=>c.o<7).sort((a,b)=>b.o-a.o)[0];if(!lower){let safe=rangCards.filter(c=>c.o<12).sort((a,b)=>b.o-b.o)[0];lower=safe||[...rangCards].sort((a,b)=>a.o-b.o)[0];}if(lower){playCardInternal(room,p,g.hands[p].indexOf(lower),'chooser lower');return;}}}if(g.leadNo===2 && g.lastTrickWinner===p){let lead2Candidates=[];for(let suit of suits){if(suit===g.rang) continue;let suitCards=g.hands[p].filter(c=>c.s===suit).sort((a,b)=>b.o-a.o);let holdsSuitAce=suitCards.some(c=>c.o===14);let suitAcePlayed=g.cardHistory.some(h=>h.card.s===suit && h.card.o===14);if(!holdsSuitAce && !suitAcePlayed && suitCards.length>=2){lead2Candidates.push(suitCards[1]);}}if(lead2Candidates.length){let chosen=pickMiddle(lead2Candidates);if(chosen){playCardInternal(room,p,g.hands[p].indexOf(chosen),'lead2 preserve ace');return;}}let nonAce=all.filter(c=>c.o!==14);if(nonAce.length){let ordinaryNonAce=nonAce.filter(c=>c.s!==g.rang);let fallbackPool=ordinaryNonAce.length?ordinaryNonAce:nonAce;let chosen=pickMiddle(fallbackPool);if(chosen){playCardInternal(room,p,g.hands[p].indexOf(chosen),'lead2 non-ace');return;}}}let chooserPartnerOpenedRang = p === (g.chooser + 2) % 4 && g.cardHistory.some(h => h.trickNo === 1 && h.player === g.chooser && h.card.s === g.rang);if(chooserPartnerOpenedRang && rangCards.length){let hasAceOfRang=rangCards.some(c=>c.o===14);let rangAceWasPlayed=g.cardHistory.some(h=>h.card.s===g.rang && h.card.o===14);let rangKingWasPlayed=g.cardHistory.some(h=>h.card.s===g.rang && h.card.o===13);if(hasAceOfRang){let lowerRang=rangCards.filter(c=>c.o!==14).sort((a,b)=>a.o-b.o)[0];if(lowerRang){playCardInternal(room,p,g.hands[p].indexOf(lowerRang),'partner opened rang has Ace');return;}}else{let safeHigh=null;if(rangAceWasPlayed){safeHigh=rangCards.find(c=>c.o===13)||null;if(!safeHigh && rangKingWasPlayed) safeHigh=rangCards.find(c=>c.o===12)||null;}if(safeHigh){playCardInternal(room,p,g.hands[p].indexOf(safeHigh),'partner opened safe high');return;}let middle=rangCards.filter(c=>c.o>=7 && c.o<=10).sort((a,b)=>b.o-a.o)[0];if(middle){playCardInternal(room,p,g.hands[p].indexOf(middle),'partner opened middle');return;}let reserve=rangCards.filter(c=>c.o<12).sort((a,b)=>b.o-a.o)[0];if(reserve){playCardInternal(room,p,g.hands[p].indexOf(reserve),'partner opened reserve');return;}}}let leadInference=inferOpponentCards(room,p,500);if(g.lastScoringWinner===p && g.lastScoringLeadNo===g.leadNo-1 && g.pending===0){let drawLead=getMiddleLeadToDrawOpponentTop(room,all,p,leadInference);if(drawLead){playCardInternal(room,p,g.hands[p].indexOf(drawLead),'draw top');return;}}if(!scoringLead){let pressureLead=getAcePressureLead(room,all,p,leadInference);if(pressureLead){playCardInternal(room,p,g.hands[p].indexOf(pressureLead),'ace pressure');return;}}if(g.leadNo===12 && all.length===2 && hasAce && rangCards.length===1){let finalAce=rangCards[0];let other=all.find(c=>c!==finalAce);if(other){playCardInternal(room,p,g.hands[p].indexOf(other),'lead12 preserve ace');return;}}if(g.leadNo===1){let ordinarySuits=suits.filter(s=>s!==g.rang && all.some(c=>c.s===s));let suitsWithoutAce=ordinarySuits.filter(s=>!all.some(c=>c.s===s && c.o===14));let candidates=suitsWithoutAce.length?suitsWithoutAce:ordinarySuits;if(candidates.length){let chosenSuit=[...candidates].sort((a,b)=>{let ca=cnt[a], cb=cnt[b];let highA=all.filter(c=>c.s===a && c.o>=12).length;let highB=all.filter(c=>c.s===b && c.o>=12).length;let threatA=unseen.filter(c=>c.s===a && c.o>Math.max(...all.filter(x=>x.s===a).map(x=>x.o))).length;let threatB=unseen.filter(c=>c.s===b && c.o>Math.max(...all.filter(x=>x.s===b).map(x=>x.o))).length;return ca-cb || highA-highB || threatA-threatB || suits.indexOf(a)-suits.indexOf(b);})[0];let openingCard=all.filter(c=>c.s===chosenSuit).sort((a,b)=>a.o-b.o)[0];if(openingCard){playCardInternal(room,p,g.hands[p].indexOf(openingCard),'opening lead');return;}}}let suitableOrdinaryScoringCard=all.some(c=> c.s!==g.rang && threats(c)===0 && voidRisk(c.s)===0 );if(scoringLead && hasAce && g.leadNo!==12 && !suitableOrdinaryScoringCard){let rangAce=rangCards.find(c=>c.o===14);if(rangAce){playCardInternal(room,p,g.hands[p].indexOf(rangAce),'scoring ace');return;}}if(scoringLead && isChooser && g.leadNo>1 && !hasAce && hasKing && hasQueen){let king=rangCards.find(c=>c.o===13);if(king){playCardInternal(room,p,g.hands[p].indexOf(king),'chooser scoring K');return;}}let ordinaryLeadPool=all.filter(c=>c.s!==g.rang);let forwardLead=chooseForwardLookingCard(room,p,ordinaryLeadPool.length?ordinaryLeadPool:all,inference);if(forwardLead){playCardInternal(room,p,g.hands[p].indexOf(forwardLead),'forward lead');return;}if(scoringLead){let ordinary=all.filter(c=>c.s!==g.rang);let pool=ordinary.length?ordinary:all;let high=[...pool].sort((a,b)=>{let sa=a.o*2+Math.min(cnt[a.s],4)*2-threats(a)*2-voidRisk(a.s)*3;let sb=b.o*2+Math.min(cnt[b.s],4)*2-threats(b)*2-voidRisk(b.s)*3;return sb-sa || b.o-a.o;})[0];playCardInternal(room,p,g.hands[p].indexOf(high),'scoring high');return;}let ordinary=all.filter(c=>c.s!==g.rang);if(ordinary.length){let middle=ordinary.filter(c=>c.o>=8 && c.o<=12);if(!middle.length) middle=ordinary.filter(c=>c.o<14);if(!middle.length) middle=ordinary;playCardInternal(room,p,g.hands[p].indexOf(pickMiddle(middle)),'middle fallback');return;}let nonAce=rangCards.filter(c=>c.o!==14);let rangLead=nonAce.length ? [...nonAce].sort((a,b)=>a.o-b.o)[0] : [...rangCards].sort((a,b)=>a.o-b.o)[0];playCardInternal(room,p,g.hands[p].indexOf(rangLead||all[0]),'rang fallback');return;}
let low=[...playable].sort((a,b)=>a.o-b.o)[0];playCardInternal(room,p,g.hands[p].indexOf(low),'lowest follow');
}
function playCardInternal(room,p,idx,reason=''){let g=room.game;if(!g||g.gameOver) return;let card=g.hands[p][idx];if(!card) return;let led=g.trick.length?g.trick[0].c.s:card.s;if(g.trick.length && card.s!==led) g.knownVoids[p].add(led);g.cardHistory.push({trickNo:g.leadNo,player:p,card:{...card},ledSuit:led,playType: card.s!==led ? (card.s===g.rang?'cut':'discard') : 'follow'});g.trick.push({p,c:card});g.hands[p].splice(idx,1);g.turn=(g.turn+1)%4;g.lastActivity=Date.now();g.turnStart=Date.now();broadcastGameState(room);if(g.trick.length===4) setTimeout(()=>endTrick(room),1500);else setTimeout(()=>checkBot(room),900);}
function endTrick(room){
let g=room.game;if(!g||g.trick.length!==4) return;let leadWasScoring=RangRules.isScoringLead({leadNo:g.leadNo,firstDone:g.firstDone,pending:g.pending});let leadStarter=g.trick[0].p;let leadStartedWithAce=g.trick[0].c.o===14;let winner=RangRules.getTrickWinner(g.trick,g.rang);if(!leadWasScoring && leadStartedWithAce && winner.p===leadStarter) g.aceScoringLeadBlocked[leadStarter]=true;g.lastTrickWinner=winner.p;g.lastTrick=[...g.trick];g.pending++;if(winner.p!==g.leadOwner){g.msg=`CUT by P${winner.p} (${room.seats[winner.p]?.name||'BOT'})! Pend=${g.pending} Adv to P${winner.p}`;g.leadOwner=winner.p;g.leadNo++;g.trick=[];g.turn=winner.p;}else{let need=RangRules.requiredPending({leadNo:g.leadNo,firstDone:g.firstDone});if(g.pending>=need){let pts=g.pending;let tm=winner.p%2===0?0:1;g.teamScore[tm]+=pts;g.lastScoringWinner=winner.p;g.lastScoringLeadNo=g.leadNo;g.msg=`P${winner.p} WINS unopposed! ${pts} leads => +${pts} => ${g.teamScore[0]}-${g.teamScore[1]}`;g.pending=0;g.firstDone=true;g.leadNo++;g.leadOwner=winner.p;g.trick=[];g.turn=winner.p;}else{g.msg=`P${winner.p} own win Pend=${g.pending} need=${need} No count`;g.leadNo++;g.trick=[];g.turn=winner.p;}}
g.lastActivity=Date.now();g.turnStart=Date.now();
if(g.leadNo>13){if(g.pending>0){let tm=g.leadOwner%2===0?0:1;g.teamScore[tm]+=g.pending;g.pending=0;}g.gameOver=true;let winTeam=g.teamScore[0]>g.teamScore[1]?0:1;let isWhiteWash=(g.teamScore[0]==13&&g.teamScore[1]==0)||(g.teamScore[1]==13&&g.teamScore[0]==0);let teamA=`${room.seats[0]?.name||'P0'}-${room.seats[2]?.name||'P2'}`;let teamB=`${room.seats[1]?.name||'P1'}-${room.seats[3]?.name||'P3'}`;if(isWhiteWash) g.msg= winTeam===0 ? `Koooooot! Team A (${teamA}) WON 13-0!` : `Koooooot! Team B (${teamB}) WON 13-0!`;else g.msg= winTeam===0 ? `Game Over! Team A (${teamA}) won ${g.teamScore[0]}-${g.teamScore[1]}` : `Game Over! Team B (${teamB}) won ${g.teamScore[1]}-${g.teamScore[0]}`;g.msg+=` | Final ${g.teamScore[0]}-${g.teamScore[1]} | Next in 5s`;io.to(room.id).emit('roundOver',{msg:g.msg,teamScore:g.teamScore,isWhiteWash,winTeam});broadcastGameState(room);
setTimeout(()=>{
 if(!rooms[room.id]) return;
 // PROMOTE QUEUE AT GAME END - FCFS
 if(rooms[room.id].queue.length>0){
   LOG(`Game over ${room.id} - promoting ${rooms[room.id].queue.length} queued`);
   // Remove takenOver/disconnected seats
   rooms[room.id].seats = rooms[room.id].seats.map(s=>{
     if(!s) return null;
     if(s.takenOver || s.disconnectedAt || s.isBot) return null;
     return s;
   });
   processQueuedPlayers(rooms[room.id]);
 }
 if(!hasHuman(rooms[room.id])){
   rooms[room.id].seats=[null,null,null,null];
   rooms[room.id].spectators=[];
   rooms[room.id].queue=[];
   resetGame(rooms[room.id]);
   LOG(`Room ${room.id} -> READY lobby`);
   broadcastGameState(rooms[room.id]);
   io.emit('roomList',Object.values(rooms).map(r=>({id:r.id,name:r.name,humans:r.seats.filter(s=>s&&!s.isBot&&!s.takenOver).length,maxHumans:r.maxHumans,hasPassword:false,score:r.game?r.game.teamScore:[0,0]})));
   if(room.id!=='GAMEROOM1' && room.id!=='GAMEROOM2' && room.id!=='bilal-lounge' && room.id!=='c8'){
     if(rooms[room.id].spectators.length===0) {delete rooms[room.id];LOG(`Room ${room.id} closed`);}
   }
   return;
 }
 resetGame(rooms[room.id]);
 broadcastGameState(rooms[room.id]);
 io.emit('roomList',Object.values(rooms).map(r=>({id:r.id,name:r.name,humans:r.seats.filter(s=>s&&!s.isBot&&!s.takenOver).length,maxHumans:r.maxHumans,hasPassword:false,score:r.game?r.game.teamScore:[0,0]})));
 if(rooms[room.id].game.rang==='?' && isSeatBot(rooms[room.id],rooms[room.id].game.chooser)) setTimeout(()=>autoPickRang(rooms[room.id],rooms[room.id].game.chooser),900);
},5000);return;}
broadcastGameState(room);if(!g.gameOver) setTimeout(()=>checkBot(room),900);
}
let idleTimers={};
function checkBot(room){
 if(!room.game||room.game.rang==='?'||room.game.gameOver) return;
 if(room.game.trick.length===4){endTrick(room);return;}
 let p=room.game.turn;
 let seat=room.seats[p];
 if(!seat || seat.isBot || seat.takenOver || seat.disconnectedAt){
   botPlay(room); return;
 }
 // human turn - schedule idle takeover only once
 let idle=Date.now()-room.game.turnStart;
 let left=30000-idle;
 if(left<=0){
   LOG(`30s idle P${p} -> instant bot`);
   seat.takenOver=true;
   io.to(room.id).emit('botTakeover',{seat:p,name:seat.name});
   botPlay(room);
   return;
 }
 if(idleTimers[room.id]) clearTimeout(idleTimers[room.id]);
 idleTimers[room.id]=setTimeout(()=>{ 
   if(!rooms[room.id]||!rooms[room.id].game) return;
   let s=rooms[room.id].seats[rooms[room.id].game.turn];
   if(s && !s.isBot && !s.takenOver && !s.disconnectedAt){
     let stillIdle=Date.now()-rooms[room.id].game.turnStart;
     if(stillIdle>=30000){
       LOG(`30s idle timeout P${rooms[room.id].game.turn} -> bot`);
       s.takenOver=true;
       io.to(room.id).emit('botTakeover',{seat:rooms[room.id].game.turn,name:s.name});
       botPlay(rooms[room.id]);
     }
   }
 }, left+100);
}

function autoPickRang(room,c){let g=room.game;if(!g||g.rang!=='?') return;let cnt={};suits.forEach(s=>cnt[s]=0);g.hands[c].forEach(x=>cnt[x.s]++);let best='♠',mx=-1;suits.forEach(s=>{if(cnt[s]>mx){mx=cnt[s];best=s;}});g.rang=best;g.rangChooserName=room.seats[c]?.name||`P${c}`;g.msg=`${g.rangChooserName} (P${c}) picked Rang ${best}. All have 13 cards.`;dealRemaining(room);broadcastGameState(room);setTimeout(()=>checkBot(room),900);}
function getRoomList(){return Object.values(rooms).map(r=>({id:r.id,name:r.name,humans:r.seats.filter(s=>s&&!s.isBot&&!s.takenOver).length,maxHumans:r.maxHumans,hasPassword:false,score:r.game?r.game.teamScore:[0,0]}));}
function cleanupRoomIfEmpty(room){if(!room) return;if(hasHuman(room)||room.spectators.length>0) return;if(room.id==='GAMEROOM1'||room.id==='GAMEROOM2'||room.id==='bilal-lounge'||room.id==='c8'){room.seats=[null,null,null,null];resetGame(room);broadcastGameState(room);return;}delete rooms[room.id];io.emit('roomList',getRoomList());}
function processQueuedPlayers(room){
 if(!room||!room.queue.length) return;
 let seatOrder=[0,2,3,1];
 for(let q of [...room.queue]){
  let idx=-1;
  for(let si of seatOrder){
    if(!room.seats[si] || room.seats[si].isBot || room.seats[si].takenOver || room.seats[si].disconnectedAt){idx=si;break;}
  }
  if(idx>=0){
   let oldSocket=room.seats[idx]?.socketId;
   room.seats[idx]={playerId:q.playerId,name:q.name,isBot:false,socketId:q.socketId,takenOver:false,disconnectedAt:null};
   room.queue=room.queue.filter(x=>x.playerId!==q.playerId);
   LOG(`Queue promote ${q.name} -> seat ${idx} in ${room.id}`);
   // Notify new player
   io.to(q.socketId).emit('youAre',{roomId:room.id,seat:idx,isSpectator:false});
  }else break;
 }
}

io.on('connection',socket=>{
LOG('conn '+socket.id);
socket.data.playerId=null;
socket.on('auth',d=>{
 let pass=d.sitePass||d.password||'';
 if(pass!==SITE_PASS){socket.emit('authFail',{msg:'wrong site pass'});return;}
 let pid=d.playerId||d.playerID||makeId();
 socket.data.playerId=pid;
 socket.data.name=d.name||'Player';
 // REJOIN LOGIC: check if this playerId already has a seat
 for(let roomId in rooms){
   let room=rooms[roomId];
   let idx=room.seats.findIndex(s=> s && s.playerId===pid);
   if(idx!==-1){
     LOG(`Rejoin ${pid} -> ${roomId} seat ${idx}`);
     room.seats[idx].socketId=socket.id;
     room.seats[idx].disconnectedAt=null;
     room.seats[idx].takenOver=false;
     room.seats[idx].name=d.name||room.seats[idx].name;
     socket.data.roomId=roomId;
     socket.data.seat=idx;
     socket.join(roomId);
     socket.emit('authOk',{playerId:pid,rejoined:true,roomId,seat:idx});
     socket.emit('youAre',{roomId,seat:idx,isSpectator:false});
     broadcastGameState(room);
     if(!room.isCustom && room.game.rang==='?' && isSeatBot(room,room.game.chooser)) setTimeout(()=>autoPickRang(room,room.game.chooser),900);
     return;
   }
 }
 socket.emit('authOk',{playerId:pid});
 io.emit('roomList',getRoomList());
});
socket.on('listRooms',()=>{socket.emit('roomList',getRoomList());});
socket.on('requestJoinRoom',data=>{
 let room=rooms[data.roomId]; if(!room){socket.emit('authFail',{msg:'room not found'});return;}
  // --- ONLY for bilal-lounge & c8 check password ---
  if(room.password){
    if(data.password !== room.password){
      socket.emit('needPassword', {roomId: room.id, roomName: room.name});
      socket.emit('errorMsg', 'Wrong password for '+room.name);
      return;
    }
  }

 let pid=socket.data.playerId||makeId(); socket.data.playerId=pid;
  let name=socket.data.name||data.name||'Player';
  // --- SPECTATOR FIX: Join as spectator clicked ---
  if(data.asSpectator){
    if(!room.spectators.find(sp=>sp.playerId===pid)){
      room.spectators.push({playerId:pid, name:name, socketId:socket.id});
    } else {
      room.spectators.forEach(sp=>{ if(sp.playerId===pid) sp.socketId=socket.id; });
    }
    socket.join(room.id);
    socket.data.roomId=room.id;
    socket.data.seat=null;
    socket.emit('youAre',{roomId:room.id, seat:null, isSpectator:true, isOwner:false});
    broadcastGameState(room);
    io.emit('roomList',getRoomList());
    LOG(`Spectator join ${name} -> ${room.id}`);
    return;
  }
  // Rejoin own seat first
 let rejoinIdx=room.seats.findIndex(s=> s && s.playerId===pid);
 if(rejoinIdx!==-1){
   room.seats[rejoinIdx].socketId=socket.id;
   room.seats[rejoinIdx].disconnectedAt=null;
   room.seats[rejoinIdx].takenOver=false;
   socket.join(room.id); socket.data.roomId=room.id; socket.data.seat=rejoinIdx;
   socket.emit('youAre',{roomId:room.id,seat:rejoinIdx,isSpectator:false,isOwner:room.ownerId===pid});
   broadcastGameState(room);
   LOG(`Rejoin via requestJoin ${pid} seat ${rejoinIdx}`);
   return;
 }
 let seatOrder=[0,2,3,1]; let seatIdx=-1;
 for(let si of seatOrder){if(!room.seats[si]||room.seats[si].isBot||room.seats[si].takenOver||room.seats[si].disconnectedAt){seatIdx=si;break;}}
 // For custom rooms, allow join if Start not pressed yet (rang == '?') even if room has game
 let gameInProgress = false;
 if(room.isCustom){
   gameInProgress = room.game && room.game.rang!=='?' && !room.game.gameOver; // custom: block only after rang picked
 }else{
   gameInProgress = room.game && room.game.rang!=='?' && !room.game.gameOver; // default same for now
 }
 if(seatIdx===-1 || gameInProgress){
  // Queue if game in progress or no seat
  if(!room.queue.find(q=>q.playerId===pid)){
    room.queue.push({playerId:pid,name,socketId:socket.id,joinedAt:Date.now()});
    LOG(`Queued ${name} for ${room.id} queue=${room.queue.length}`);
  }
  socket.join(room.id); socket.data.roomId=room.id;
  socket.emit('youAre',{roomId:room.id,seat:null,isSpectator:true,queued:true,position:room.queue.findIndex(q=>q.playerId===pid)+1});
  socket.emit('queued',{position:room.queue.findIndex(q=>q.playerId===pid)+1});
  broadcastGameState(room);return;
 }
 room.seats[seatIdx]={playerId:pid,name,socketId:socket.id,isBot:false,takenOver:false,disconnectedAt:null};
 socket.join(room.id); socket.data.roomId=room.id; socket.data.seat=seatIdx;
 room.game.lastActivity=Date.now(); room.game.turnStart=Date.now();
 socket.emit('youAre',{roomId:room.id,seat:seatIdx,isSpectator:false,isOwner:room.ownerId===pid});
 LOG(`Join ${room.id} seat ${seatIdx} ${name}`);
 broadcastGameState(room);
 // CUSTOM ROOMS: don't auto-start, wait for owner Start button
 if(!room.isCustom){
   if(room.game.rang==='?' && isSeatBot(room,room.game.chooser)) setTimeout(()=>autoPickRang(room,room.game.chooser),900);
   else setTimeout(()=>checkBot(room),900);
 }
});
socket.on('chooseRang',rang=>{
 let room=rooms[socket.data.roomId]; if(!room||!room.game) return;
 let seat=socket.data.seat; if(room.game.chooser!==seat) return; if(room.game.rang!=='?') return; if(!suits.includes(rang)) return;
 room.game.rang=rang; room.game.rangChooserName=room.seats[seat]?.name||`P${seat}`;
 room.game.msg=`${room.game.rangChooserName} picked Rang ${rang}. All have 13 cards.`;
 dealRemaining(room); broadcastGameState(room); setTimeout(()=>checkBot(room),900);
});
socket.on('playCard',idx=>{
 let room=rooms[socket.data.roomId]; if(!room||!room.game) return;
 if(room.game.rang==='?'){socket.emit('playFail',{msg:'Rang not picked yet'});return;}
 let seat=socket.data.seat; if(seat===null||room.game.turn!==seat) return;
 let seatObj=room.seats[seat];
 if(seatObj && seatObj.takenOver){
   // Human came back and played - clear takeover
   seatObj.takenOver=false;
   seatObj.disconnectedAt=null;
   LOG(`Human back P${seat} cleared takeover`);
 }
 let hand=room.game.hands[seat]; if(!hand||idx<0||idx>=hand.length) return;
 let led=room.game.trick.length?room.game.trick[0].c.s:null;
 if(led && hand.some(c=>c.s===led) && hand[idx].s!==led) return;
 let scoring=RangRules.isScoringLead({leadNo:room.game.leadNo,firstDone:room.game.firstDone,pending:room.game.pending});
 if(room.game.trick.length===0 && room.game.leadNo<12 && scoring && room.game.aceScoringLeadBlocked[seat] && hand[idx].o===14) return;
 if(scoring && room.game.aceScoringLeadBlocked[seat] && room.game.trick.length===0) room.game.aceScoringLeadBlocked[seat]=false;
 playCardInternal(room,seat,idx);
});
socket.on('leaveRoom',()=>{
 let roomId=socket.data.roomId; if(!roomId) return; let room=rooms[roomId]; if(!room) return;
 let seat=socket.data.seat;
 let gameActive = room.game && room.game.rang!=='?' && !room.game.gameOver;
 if(seat!==null&&room.seats[seat]){
   if(gameActive){
     room.seats[seat].takenOver=true;
     room.seats[seat].socketId=null;
     LOG(`Leave ${roomId} seat ${seat} during game -> bot takeover`);
   } else {
     room.seats[seat]=null;
     LOG(`Leave ${roomId} seat ${seat}`);
   }
 }
 room.spectators=room.spectators.filter(s=>s.playerId!==socket.data.playerId);
 room.queue=room.queue.filter(q=>q.playerId!==socket.data.playerId);
 socket.leave(roomId); socket.data.roomId=null; socket.data.seat=null;
 socket.emit('leftRoom',{roomId});
 broadcastGameState(room);
 io.emit('roomList',getRoomList());
 if(gameActive){
   if(seat!==null) setTimeout(()=>checkBot(room),400);
 } else {
   cleanupRoomIfEmpty(room);
 }
});
socket.on('disconnect',()=>{
 let roomId=socket.data.roomId; if(!roomId) return; let room=rooms[roomId]; if(!room) return;
 let seat=socket.data.seat;
 if(seat!==null && seat>=0 && room.seats[seat] && room.seats[seat].playerId===socket.data.playerId){
  room.seats[seat].disconnectedAt=Date.now();
  room.seats[seat].socketId=null;
  io.to(room.id).emit('playerDisconnected',{seat,name:room.seats[seat].name,countdown:20});
  LOG(`Disconnect ${roomId} seat ${seat} grace 20s`);
  setTimeout(()=>{
    if(rooms[roomId] && rooms[roomId].seats[seat] && rooms[roomId].seats[seat].disconnectedAt){
      rooms[roomId].seats[seat].takenOver=true;
      LOG(`Grace expired ${roomId} seat ${seat} -> instant bot`);
      io.to(roomId).emit('botTakeover',{seat,reason:'disconnected 20s'});
      checkBot(rooms[roomId]);
    }
  },20000);
  // Full seat clear after 5 min if no rejoin
  setTimeout(()=>{
    if(rooms[roomId] && rooms[roomId].seats[seat] && rooms[roomId].seats[seat].disconnectedAt){
      rooms[roomId].seats[seat]=null;
      LOG(`Seat ${seat} in ${roomId} cleared after 5min`);
      broadcastGameState(rooms[roomId]);
      processQueuedPlayers(rooms[roomId]);
    }
  },300000);
 }else{
  room.spectators=room.spectators.filter(s=>s.playerId!==socket.data.playerId);
  room.queue=room.queue.filter(q=>q.playerId!==socket.data.playerId);
  cleanupRoomIfEmpty(room);
 }
});
socket.on('createRoom',data=>{
 let r=createRoom(data.name||'Custom Room',data.maxHumans||4,true,socket.data.playerId,data.allowSpectators!==false);
 let seatIdx=0;
 r.seats[seatIdx]={playerId:socket.data.playerId,name:socket.data.name||'Owner',isBot:false,socketId:socket.id,takenOver:false,disconnectedAt:null};
 socket.data.roomId=r.id; socket.join(r.id); socket.data.seat=seatIdx;
 socket.emit('youAre',{roomId:r.id,seat:seatIdx,isSpectator:false,isOwner:true});
 io.emit('roomList',getRoomList()); broadcastGameState(r);
 socket.emit('roomCreated',{roomId:r.id});
});
socket.on('startGame',()=>{
 let room=rooms[socket.data.roomId]; if(!room) return;
 let pid=socket.data.playerId;
 let isOwner = !room.ownerId || room.ownerId===pid || room.seats[0]?.playerId===pid;
 if(room.isCustom && !isOwner) return;
 LOG(`StartGame triggered by ${pid} in ${room.id} queue=${room.queue.length}`);
 // Before reset, promote queue into empty/takenOver seats
 processQueuedPlayers(room);
 resetGame(room);
 broadcastGameState(room);
 io.emit('roomList',getRoomList());
 if(isSeatBot(room, room.game.chooser)) setTimeout(()=>autoPickRang(room, room.game.chooser),500);
});
socket.on('voice-message',d=>{
 let room=rooms[socket.data.roomId||d.roomId]; if(!room) return;
 io.to(room.id).emit('voice-message',{audio:d.audio,name:d.name||socket.data.name});
});
});
app.get('/',(req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
(()=>{let r1=createRoom("Game Room 1",4);let oldId1=r1.id;rooms["GAMEROOM1"]=r1;r1.id="GAMEROOM1";r1.name="Game Room 1";delete rooms[oldId1];let r2=createRoom("Game Room 2",4);let oldId2=r2.id;rooms["GAMEROOM2"]=r2;r2.id="GAMEROOM2";r2.name="Game Room 2";delete rooms[oldId2];LOG("Rooms GAMEROOM1/2 created - STABLE-v2 INSTANT BOT + REJOIN");})();
server.listen(PORT,()=>LOG(`Server on ${PORT} PASS=${SITE_PASS} v2`));
