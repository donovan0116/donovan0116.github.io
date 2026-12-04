'use strict';

const $ = selector => document.querySelector(selector);
const story = $('#story');
const hold = $('#hold');
const ending = $('#old-message');
const footer = $('footer');
const sections = Array.from(document.querySelectorAll('.beat'));
const titles = ['迁移预览', '习惯同步', '通话记录', '一致性验证'];
const spokenLine = '妈，下个礼拜天你别接，等我打第二遍。';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let scene = -1;
let holding = false;
let phase = 'ready';
let rings = 0;
let ringTimer, idleTimer, finishTimer, frame;
let soundOn = false;
let audioContext;
let utterance;
const recording = new Audio('message.wav');
recording.preload = 'none';

for (const pair of document.querySelectorAll('.pair')) {
  for (let i = 0; i < 2; i++) pair.append($('#handset').content.cloneNode(true));
}
const live = $('.live-pair');
const newPhone = live.querySelector('.handset:last-child');
const particle = document.createElement('i');
particle.className = 'transfer-tile';
live.append(particle);

function stopVoice() {
  recording.pause();
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}
function playVoice() {
  stopVoice();
  const fallback = () => {
    if (ending.hidden || document.hidden) return;
    recording.currentTime = 0;
    recording.play().catch(() => { $('#play-message').textContent = '重试播放'; });
  };
  const voice = window.speechSynthesis?.getVoices().find(v => /^(cmn|zh[-_](CN|Hans|SG))/i.test(v.lang));
  if (!voice) { fallback(); return; }
  utterance = new SpeechSynthesisUtterance(spokenLine);
  utterance.lang = voice.lang; utterance.voice = voice; utterance.rate = .92; utterance.pitch = .85;
  utterance.onerror = e => { if (!['interrupted','canceled'].includes(e.error)) fallback(); };
  window.speechSynthesis.speak(utterance);
}
function enableSound() {
  soundOn = true;
  $('#sound-label').textContent = '声音开'; $('#sound').setAttribute('aria-pressed', 'true');
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!audioContext && Context) audioContext = new Context();
  audioContext?.resume().catch(() => {});
  window.speechSynthesis?.getVoices();
}
$('#sound').addEventListener('click', () => {
  if (!soundOn) { enableSound(); return; }
  soundOn = false; stopVoice(); audioContext?.suspend().catch(() => {});
  $('#sound-label').textContent = '声音关'; $('#sound').setAttribute('aria-pressed', 'false');
});
$('#play-message').addEventListener('click', () => { enableSound(); playVoice(); });

function ring() {
  if (scene !== 1 || document.hidden) return;
  if (rings >= 4) {
    $('#ring-text').textContent = '新设备已接听';
    $('#ring-note').textContent = '原设备未操作';
    newPhone.querySelector('.call-detail').textContent = '通话中　00:01';
    return;
  }
  rings++;
  $('#ring-text').textContent = '第 ' + rings + ' 声';
  if (soundOn && audioContext?.state === 'running') {
    const now = audioContext.currentTime;
    for (const delay of [0, .19]) {
      const osc = audioContext.createOscillator(), gain = audioContext.createGain();
      osc.frequency.value = 580;
      gain.gain.setValueAtTime(.0001,now+delay);
      gain.gain.exponentialRampToValueAtTime(.045,now+delay+.018);
      gain.gain.exponentialRampToValueAtTime(.0001,now+delay+.15);
      osc.connect(gain).connect(audioContext.destination);
      osc.start(now+delay); osc.stop(now+delay+.16);
    }
  }
  ringTimer = setTimeout(ring, 850);
}

function inVerification() {
  const rect = $('#verify').getBoundingClientRect();
  return scene === 3 && rect.bottom > innerHeight * .32 && rect.top < innerHeight * .77 && !document.hidden;
}
function finish() {
  phase = 'ended';
  hold.textContent = '验证已结束';
  if (scene === 3) { $('#meter').textContent = '100%'; story.style.setProperty('--pct', '100%'); }
  story.classList.add('ended');
  ending.hidden = false; footer.hidden = false;
  if (soundOn && inVerification()) playVoice();
}
function takeOver() {
  if (phase !== 'ready' || holding || !inVerification()) return;
  phase = 'taken';
  story.classList.add('taken'); hold.disabled = true;
  $('#instruction').textContent = '原设备已停下。新设备仍有一次操作。';
  $('#verify-result').textContent = '新设备正在继续划动…';
  finishTimer = setTimeout(() => {
    newPhone.querySelector('.erase').textContent = '☑ 清除旧设备';
    $('#verify-result').textContent = '确认，旧设备可清除';
    finishTimer = setTimeout(finish, 850);
  }, 850);
}
function waitForStillness(delay = 2300) {
  clearTimeout(idleTimer);
  if (phase === 'ready' && !holding && inVerification()) idleTimer = setTimeout(takeOver, delay);
}
function press() {
  if (phase !== 'ready') return;
  holding = true; clearTimeout(idleTimer);
  if (scene === 3) $('#verify-result').textContent = '正在同步手势，请松开';
}
function release() {
  if (!holding) return;
  holding = false; waitForStillness(800);
}
window.addEventListener('touchstart', press, {passive:true});
window.addEventListener('touchend', e => { if (!e.touches.length) release(); }, {passive:true});
window.addEventListener('touchcancel', release, {passive:true});
hold.addEventListener('contextmenu', event => event.preventDefault());
hold.addEventListener('pointerdown', e => { hold.setPointerCapture(e.pointerId); press(); });
hold.addEventListener('pointerup', release);
hold.addEventListener('lostpointercapture', release);
hold.addEventListener('keydown', e => {
  if ([' ', 'Enter'].includes(e.key)) { e.preventDefault(); press(); }
});
hold.addEventListener('keyup', e => {
  if ([' ', 'Enter'].includes(e.key)) { e.preventDefault(); release(); }
});
hold.addEventListener('click', () => waitForStillness(800));
hold.addEventListener('blur', release);

function update() {
  frame = null;
  const compact = matchMedia('(max-width:720px) and (orientation:portrait)').matches;
  const guide = compact ? $('.monitor').offsetHeight + 90 : innerHeight * .56;
  let index = 0;
  for (let i = 1; i < sections.length; i++) {
    if (sections[i].getBoundingClientRect().top <= guide) index = i;
  }
  const bounds = sections[index].getBoundingClientRect();
  const progress = Math.max(0, Math.min(1, (guide - bounds.top) / bounds.height));
  if (index !== scene) {
    clearTimeout(ringTimer);
    scene = index; story.dataset.scene = sections[index].id;
    $('#monitor-title').textContent = titles[index];
    if (index === 1) { rings = 0; $('#ring-note').textContent = '已保留你的接听习惯'; newPhone.querySelector('.call-detail').textContent = '来电'; ring(); }
    if (index === 2) newPhone.querySelector('.call-detail').textContent = '已结束　08:16';
  }
  const pct = phase === 'ended' && index === 3 ? 100 : Math.round((index + progress) * 25);
  story.style.setProperty('--pct', pct + '%');
  $('#meter').textContent = pct.toString().padStart(2, '0') + '%';
  if (phase === 'ready' || index !== 3) story.style.setProperty('--move', (reduced.matches ? 0 : -18 * progress) + 'px');
  const scaled = progress * 3, step = Math.min(2, Math.floor(scaled)), local = scaled - step;
  newPhone.querySelectorAll('.tiles i').forEach((tile,i) => tile.classList.toggle('copied', index > 0 || scaled >= i + .85));
  particle.hidden = index !== 0 || local < .08 || local > .88 || reduced.matches;
  if (!particle.hidden) {
    particle.style.backgroundImage = 'url(photo-' + step + '.webp)';
    particle.style.transform = 'translate(' + ((local-.5)*360) + '%, ' + (-Math.sin(local*Math.PI)*65) + '%) rotate(' + (local*14-7) + 'deg)';
  }
  waitForStillness();
}
function schedule() {
  clearTimeout(idleTimer);
  if (!frame) frame = requestAnimationFrame(update);
}
window.addEventListener('scroll', schedule, {passive:true});
window.addEventListener('resize', schedule);
document.addEventListener('visibilitychange', () => {
  clearTimeout(idleTimer); clearTimeout(ringTimer); holding = false;
  if (document.hidden) { stopVoice(); return; }
  if (scene === 1) ring();
  schedule();
});
$('#replay').addEventListener('click', () => {
  stopVoice(); clearTimeout(ringTimer); clearTimeout(finishTimer); clearTimeout(idleTimer);
  holding = false; phase = 'ready'; scene = -1;
  story.classList.remove('ended','taken'); hold.disabled = false; hold.textContent = '按住验证';
  ending.hidden = true; footer.hidden = true;
  $('#instruction').textContent = '轻轻划动，然后松开手。两台设备应该会同时停下。';
  $('#verify-result').textContent = '等待手势结束';
  newPhone.querySelector('.erase').textContent = '□ 清除旧设备';
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  window.scrollTo(0,0); $('.brand').focus({preventScroll:true}); update();
});
update();
