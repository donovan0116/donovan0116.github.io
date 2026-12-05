(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const visible = (id, show) => { $(id).hidden = !show; };
  const status = text => { $("room-status").textContent = text; };
  const peers = new Map();
  let role = "", ownName = "", feed = [], rollBusy = false;
  let session = 0, sequence = 0, publishTimer;
  const offerHash = location.hash.startsWith("#join=") ? location.hash.slice(6) : "";
  window.addEventListener("hashchange", () => {
    if (offerHash || location.hash.startsWith("#join=")) location.reload();
  });
  if (offerHash || new URLSearchParams(location.search).has("room")) $("room-panel").open = true;

  function lobby() {
    visible("room-create", !offerHash);
    visible("room-join", !!offerHash);
    visible("room-lobby", true);
    visible("battle-editor", !offerHash);
    visible("btnReset", !offerHash);
    if (offerHash) status("填写称呼，生成应答并发回给邀请你的主持人。");
  }
  lobby();
  if (!window.RTCPeerConnection || !window.crypto?.getRandomValues) {
    status("当前浏览器无法建立直连，请在新版 Safari、Chrome 或 Edge 中打开。");
    $("room-create").disabled = $("room-join").disabled = true;
    return;
  }
  function token() {
    return [...crypto.getRandomValues(new Uint8Array(12))].map(n => n.toString(16).padStart(2,"0")).join("");
  }
  function signal(id, desc) {
    return btoa(JSON.stringify({v:1,id,type:desc.type,sdp:desc.sdp})).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
  }
  function decode(raw, type) {
    try {
      if (raw.length > 60000) throw Error();
      const data = JSON.parse(atob(raw.trim().replace(/-/g,"+").replace(/_/g,"/")));
      if (data.v !== 1 || data.type !== type || !/^[a-f0-9]{24}$/.test(data.id) ||
          typeof data.sdp !== "string" || !data.sdp.includes("m=application ") || /^m=(audio|video) /m.test(data.sdp)) throw Error();
      return data;
    } catch { throw Error(type === "offer" ? "邀请链接不完整，请让主持人重新生成。" : "应答无效，请完整复制玩家回传的应答。"); }
  }
  // Exchange complete descriptions through chat, including candidates discovered via STUN.
  async function gather(peer, description) {
    await peer.pc.setLocalDescription(description);
    const pc = peer.pc;
    if (pc.iceGatheringState !== "complete") await new Promise(resolve => {
      function finish() {
        clearTimeout(timer); pc.removeEventListener("icegatheringstatechange", changed); resolve();
      }
      function changed() { if (pc.iceGatheringState === "complete") finish(); }
      const timer = setTimeout(finish, 5500);
      pc.addEventListener("icegatheringstatechange", changed); changed();
    });
    if (!peers.has(peer.id)) throw Error("邀请已结束，请重新生成。");
    if (!pc.localDescription?.sdp.includes("a=candidate:")) throw Error("没有可用的网络地址，请切换网络后重试。");
    return signal(peer.id, pc.localDescription);
  }
  function send(peer, data) {
    if (peer.channel?.readyState !== "open") return false;
    try { peer.channel.send(JSON.stringify(data)); return true; }
    catch { return false; }
  }
  function broadcast(data) {
    for (const peer of peers.values()) if (peer.name) send(peer, data);
  }
  function showMembers(names) { $("room-members").textContent = "在桌 · " + names.join("、"); }
  function members() {
    const names = [ownName + "（主持）", ...[...peers.values()].filter(p => p.name).map(p => p.name)];
    showMembers(names); broadcast({type:"members", names});
  }
  function displayFeed() {
    $("room-history").replaceChildren(...feed.map(entry => {
      const li = document.createElement("li"); li.textContent = entry.name + "　" + entry.text; return li;
    }));
  }
  function record(entry) {
    if (feed.some(item => item.id === entry.id)) return;
    feed.unshift(entry); feed.length = Math.min(feed.length, 30); displayFeed();
  }
  function battle() { return {type:"battle", text:window.readBattleReport()}; }
  window.addEventListener("battle-change", () => {
    if (role !== "host") return;
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => { if (role === "host") broadcast(battle()); }, 75);
  });

  function start(as, name) {
    session++; role = as; ownName = name; feed = []; sequence = 0; displayFeed();
    visible("room-lobby", false); visible("host-tools", as === "host"); visible("room-leave",true);
    visible("room-table",true); visible("battle-view", as === "guest");
    visible("battle-editor", as === "host"); visible("btnReset", as === "host");
    $("room-roll").disabled = as !== "host";
    $("roll-error").textContent = ""; $("shared-battle").textContent = "等待主持人发送战况…";
    if (as === "host") { members(); status("房间已创建。请为每位玩家生成单独的邀请。保持本页打开。"); }
  }
  function closePeer(peer) {
    if (!peers.delete(peer.id)) return;
    clearTimeout(peer.timer); peer.pc.close();
    if (role === "host") members();
    else if (role === "guest") {
      $("room-roll").disabled = true; $("room-members").textContent = "";
      status("已断开。请向主持人索取新邀请，打开后可重新同步当前战况和最近骰点。");
    }
  }
  function leave() {
    role = ""; session++; rollBusy = false;
    clearTimeout(publishTimer);
    for (const peer of [...peers.values()]) closePeer(peer);
    for (const id of ["host-tools","guest-tools","room-table","invite-fields","room-leave"]) visible(id,false);
    for (const id of ["invite-code","incoming-answer","reply-code"]) $(id).value = "";
    $("room-roll").disabled = true; feed = [];
    status("已离开房间。主持人可重新建房继续本机战斗。"); lobby();
    if (offerHash) { visible("room-join",false); status("已离开。再次连接请打开主持人新发的邀请。"); }
  }
  function newPeer(id) {
    const pc = new RTCPeerConnection({iceServers:[{urls:"stun:stun.cloudflare.com:3478"}]});
    const peer = {id, pc, name:"", channel:null, rolling:false, lastRoll:0};
    peers.set(id,peer);
    function checkLink() {
      if (!peers.has(id)) return;
      if (role === "guest" && (pc.connectionState === "disconnected" || pc.iceConnectionState === "disconnected")) {
        $("room-roll").disabled = true;
        status("连接中断，正在等待恢复。下方是上次收到的战况。");
      } else if (role === "guest" && pc.connectionState === "connected" && peer.channel?.readyState === "open") {
        send(peer, {type:"sync"});
      }
      if (pc.connectionState === "failed" || pc.iceConnectionState === "failed") {
        closePeer(peer); status("直连失败。请换 Wi-Fi 或移动网络，再生成一份新邀请。");
      }
    }
    pc.onconnectionstatechange = pc.oniceconnectionstatechange = checkLink;
    // An unused invitation holds an ICE connection until it expires.
    peer.timer = setTimeout(() => {
      if (peer.channel?.readyState !== "open") {
        closePeer(peer); status("邀请已过期或网络未连通，请重新生成邀请。");
      }
    }, 5*60*1000);
    return peer;
  }
  function attach(peer, channel) {
    peer.channel = channel;
    channel.onopen = () => {
      clearTimeout(peer.timer);
      if (role === "guest") send(peer,{type:"hello",name:ownName});
    };
    channel.onclose = () => closePeer(peer);
    channel.onmessage = e => {
      if (typeof e.data !== "string" || e.data.length > 20000) return;
      try {
        const m = JSON.parse(e.data);
        if (role === "host") {
          if (m.type === "hello" && !peer.name && typeof m.name === "string" && m.name.trim()) {
            peer.name = m.name.trim().slice(0,24); send(peer,battle());
            for (const entry of [...feed].reverse()) send(peer,{type:"entry",entry});
            members(); status(peer.name + " 已加入。可继续邀请其他玩家。");
          } else if (m.type === "sync" && peer.name) {
            send(peer,battle());
            for (const entry of [...feed].reverse()) send(peer,{type:"entry",entry});
          } else if (m.type === "roll" && peer.name) void performRoll(peer, m);
        } else if (role === "guest") {
          if (m.type === "battle" && typeof m.text === "string") {
            $("shared-battle").textContent = m.text; visible("guest-tools",false);
            $("room-roll").disabled = false; status("已连接。主持人推进战斗，所有人都可以公开掷骰。");
          } else if (m.type === "members" && Array.isArray(m.names)) showMembers(m.names);
          else if (m.type === "entry" && typeof m.entry?.text === "string" && typeof m.entry.name === "string") record(m.entry);
          else if (m.type === "error") $("roll-error").textContent = String(m.text);
        }
      } catch { /* Ignore unrecognized peer messages. */ }
    };
  }
  function nick() {
    const value = $("room-name").value.trim();
    if (!value) { $("room-name").focus(); throw Error("请先填写团内称呼。"); }
    return value.slice(0,24);
  }
  function action(id, fn) {
    $(id).onclick = async () => {
      $(id).disabled = true;
      try { await fn(); } catch (error) { status(error.message || "连接失败，请重试。"); }
      finally { $(id).disabled = false; }
    };
  }
  action("room-create", () => start("host",nick()));
  action("room-invite", async () => {
    if (peers.size >= 16) throw Error("连接数量已满，请等待未使用的邀请过期。");
    $("invite-code").value = ""; visible("invite-fields",true); status("正在生成邀请…");
    const peer = newPeer(token());
    try {
      attach(peer,peer.pc.createDataChannel("dice-room-v1"));
      const code = await gather(peer,await peer.pc.createOffer());
      const link = new URL("combat.html?room=1",location.href); link.hash = "join="+code;
      $("invite-code").value = link.href; status("请把邀请链接发给一位玩家，等对方回传应答。");
    } catch (error) { closePeer(peer); throw error; }
  });
  action("room-join",async () => {
    const name = nick(), offer = decode(offerHash,"offer");
    start("guest",name); status("正在生成入房应答…");
    const peer = newPeer(offer.id);
    try {
      peer.pc.ondatachannel = e => attach(peer,e.channel);
      await peer.pc.setRemoteDescription({type:"offer",sdp:offer.sdp});
      $("reply-code").value = await gather(peer,await peer.pc.createAnswer());
      visible("guest-tools",true); status("请复制应答发回给主持人，等待确认连接。");
    } catch (error) { leave(); throw error; }
  });
  action("room-accept",async () => {
    const answer = decode($("incoming-answer").value,"answer"), peer = peers.get(answer.id);
    if (!peer || peer.pc.signalingState !== "have-local-offer") throw Error("找不到对应邀请，可能已使用或已过期。");
    await peer.pc.setRemoteDescription({type:"answer",sdp:answer.sdp});
    $("incoming-answer").value = ""; status("正在直连，双方请保持页面打开…");
    clearTimeout(peer.timer);
    if (peer.channel.readyState !== "open") peer.timer = setTimeout(() => {
      if (peer.channel.readyState !== "open") { closePeer(peer); status("未能直连，请换网络后重新邀请。"); }
    },35000);
  });
  $("room-leave").onclick = leave;
  document.querySelectorAll("[data-copy]").forEach(btn => {
    btn.onclick = async () => {
      const field = $(btn.dataset.copy); if (!field.value) return;
      try { await navigator.clipboard.writeText(field.value); status("已复制，可以发给对方。"); }
      catch { field.focus(); field.select(); status("已选中，请长按复制。"); }
    };
  });
  function rollParams(m) {
    if (m.mode === "free" && typeof m.expr === "string" && m.expr.length <= 80 && m.expr.trim()) return {mode:"free",expr:m.expr};
    if (m.mode === "check" && Number.isInteger(m.challenge) && m.challenge>=1 && m.challenge<=50 &&
        Number.isInteger(m.add) && m.add>=0 && m.add<=10) return {mode:"check",challenge:m.challenge,add:m.add};
    throw Error("请检查骰式或挑战值。");
  }
  async function performRoll(peer, m) {
    const activeSession = session;
    function fail(text) {
      if (peer) send(peer,{type:"error",text}); else $("roll-error").textContent = text;
    }
    if (peer && (peer.rolling || Date.now()-peer.lastRoll<400)) { fail("请稍候再掷。"); return; }
    if (peer) {peer.rolling = true; peer.lastRoll = Date.now();}
    try {
      const payload = rollParams(m);
      const response = await requestDice("/api/roll",{method:"POST",body:JSON.stringify(payload)});
      const result = await response.json();
      if (!result.ok) throw Error(result.error || "掷骰失败。");
      if (activeSession !== session || role !== "host" || (peer && !peers.has(peer.id))) return;
      const entry = {id:++sequence,name:peer ? peer.name : ownName,text:result.text.slice(0,1800)};
      record(entry); broadcast({type:"entry",entry});
    } catch (error) { if (session===activeSession) fail(error.message); }
    finally { if (peer) peer.rolling = false; }
  }
  $("room-mode").onchange = () => {
    const free = $("room-mode").value === "free";
    visible("expression-field",free); visible("challenge-field",!free); visible("add-field",!free);
  };
  $("room-roll-form").onsubmit = async e => {
    e.preventDefault(); if (rollBusy || $("room-roll").disabled) return;
    const msg = {type:"roll",mode:$("room-mode").value,expr:$("roll-expression").value,
      challenge:Number($("roll-challenge").value),add:Number($("roll-add").value)};
    $("roll-error").textContent = "";
    if (role === "host") {
      rollBusy = true;
      try { await performRoll(null,msg); } finally { rollBusy = false; }
    } else if (role === "guest" && !send([...peers.values()][0] || {},msg)) status("已断开，请向主持人索取新邀请。");
  };
})();
