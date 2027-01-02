/* =====================================================================
   플레오스 패드 — Pleos Connect 감성 독립판 (4차 · v2.2)
   - 홈: 실시간 미니 다크 지도 + 시계·속도계·상담 메모, 큰 원터치 버튼 + 최근 목적지 칩
   - 라라 음성 비서: 음성 검색(Web Speech API) + 한국어 음성 안내(TTS)
   - v2.1: 첫 로드 자동 GPS 내 위치 추적 · 길안내를 작은 지도 안에서 경로선/거리/시간으로 표시
           (외부 내비 앱은 ‘티맵 앱 열기’ 버튼을 눌렀을 때만 열림)
   - v2.2: 주행 GPS 자동 따라가기 강화 — 첫 수신·주행 중 TMAP/Leaflet 모두 내 위치 중심 + 주행 줌 16,
           TMAP 미니 지도에도 내 위치 점 표시·실시간 좌표 갱신, 손으로 끌 때만 자동 따라가기 해제(자유 이동),
           홈 TMAP 배지 ‘대기’→‘연결됨’ 정확 갱신, 홈 한 화면 컴팩트(한 번에 찾기 + 최근 목적지 칩),
           TMAP 로고/축척 위치 정리(GPS 배지와 겹침 방지)
   - 기본 길안내 앱 기억(localStorage) · TMAP SDK 로딩 진단/REST 독립 동작
   모든 데이터는 이 기기 브라우저 localStorage에만 저장됩니다.
   ===================================================================== */
(function () {
  'use strict';

  /* ============================== 상수 ============================== */

  const APP_VERSION = '2.2';
  const FOLLOW_ZOOM = 16; // v2.2: 주행 중 내 위치를 따라갈 때 기본 줌(TMAP·Leaflet 공통)
  const STORAGE_KEY = 'pleosPad.v1';
  const LAST_POS_KEY = 'pleosPad.lastPos.v1'; // v2.1: 마지막 GPS 좌표 캐시(첫 화면 지연 제거)
  const OSRM_ROUTE_URL = 'https://router.project-osrm.org/route/v1/driving/';
  const DEFAULT_VIEW = { lat: 35.1605, lng: 126.8240, zoom: 15 };
  const DEALER = { name: '현대자동차 어등대리점', address: '광주 광산구 무진대로 236', lat: 35.1605, lng: 126.8240 };

  // 기본 지도 타일: OpenStreetMap 표준 타일(키 불필요)
  // 다크 테마에서는 CSS 필터로 반전해 다크 지도처럼 보여줍니다 (CartoDB는 2027-01 기준 키 없이 워터마크 타일만 반환).
  const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

  const SPRITE_ICONS = ['i-link', 'i-car', 'i-calc', 'i-at', 'i-star', 'i-store', 'i-wrench', 'i-cup', 'i-memo', 'i-building', 'i-briefcase', 'i-pin'];
  const TINTS = ['blue', 'cyan', 'violet', 'green', 'amber', 'rose', 'slate'];

  const PROVIDERS = {
    tmap: { name: '티맵' },
    kakao: { name: '카카오맵' },
    naver: { name: '네이버지도' },
    google: { name: '구글 지도' }
  };

  const NEARBY = {
    fuel: { label: '주유소', tmap: '주유소', osm: '["amenity"="fuel"]' },
    ev: { label: '전기차 충전소', tmap: 'EV충전소;충전소', osm: '["amenity"="charging_station"]' },
    parking: { label: '주차장', tmap: '주차장', osm: '["amenity"="parking"]' },
    cafe: { label: '카페', tmap: '카페', osm: '["amenity"="cafe"]' },
    food: { label: '맛집', tmap: '음식;TV맛집', osm: '["amenity"="restaurant"]' },
    store: { label: '편의점', tmap: '편의점', osm: '["shop"="convenience"]' },
    service: { label: '현대자동차 서비스센터', tmap: '정비소', osm: '["shop"="car_repair"]' }
  };

  function defaultApps() {
    return [
      { id: 'def-mtops', title: '현대자동차 mtops', subtitle: '판매관리 TOPS', url: 'https://mtops.hmc.co.kr/member/login.do', icon: 'i-car', tint: 'blue', custom: false },
      { id: 'def-mywebi', title: '견적 마이웹아이', subtitle: 'mywebi.com', url: 'https://www.mywebi.com/', icon: 'i-calc', tint: 'cyan', custom: false },
      { id: 'def-sns', title: 'SNS @hyundai.raraland', subtitle: 'Threads', url: 'https://www.threads.com/@hyundai.raraland', icon: 'i-at', tint: 'violet', custom: false }
    ];
  }

  function defaultFavorites() {
    return [
      { id: 'fav-home', slot: 'home', label: '집', address: '', lat: null, lng: null, icon: 'i-home', placeholder: '집 주소를 입력하세요' },
      { id: 'fav-work', slot: 'work', label: '회사', address: '', lat: null, lng: null, icon: 'i-briefcase', placeholder: '회사 주소를 입력하세요' },
      { id: 'fav-dealer', slot: 'dealer', label: '전시장', address: '', lat: null, lng: null, icon: 'i-car', placeholder: '현대자동차 어등대리점 (광주 광산구 무진대로 236)' }
    ];
  }

  function defaultState() {
    return {
      version: 1,
      settings: { theme: 'dark', tmapKey: '', provider: 'tmap', traffic: false, tts: true },
      memos: [],
      favorites: defaultFavorites(),
      recents: [],
      apps: defaultApps()
    };
  }

  /* ============================== 도우미 ============================== */

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const two = (n) => String(n).padStart(2, '0');
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  // 한국어 조사 고르기: 받침이 있으면 withBatchim, 없으면 withoutBatchim
  function josa(word, withBatchim, withoutBatchim) {
    const s = String(word == null ? '' : word).trim();
    if (!s) return withoutBatchim;
    const ch = s.charCodeAt(s.length - 1);
    if (ch < 0xAC00 || ch > 0xD7A3) return withoutBatchim;
    return ((ch - 0xAC00) % 28) > 0 ? withBatchim : withoutBatchim;
  }
  // '으로/로' 조사 붙이기 (예: 티맵으로, 네이버지도로)
  const withRo = (word) => `${word}${josa(word, '으로', '로')}`;

  function haversineKm(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function fmtDist(km) {
    if (!isFinite(km)) return '—';
    return km < 1 ? `약 ${Math.round(km * 1000)} m` : `약 ${km.toFixed(km < 10 ? 1 : 0)} km`;
  }

  function fmtClock12(d) {
    const h = d.getHours();
    return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${two(d.getMinutes())}`;
  }
  function fmtClock24(d) { return `${two(d.getHours())}:${two(d.getMinutes())}`; }
  const WEEK = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  function fmtDate(d) { return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEK[d.getDay()]}`; }

  function friendlyTime(ts) {
    const now = new Date();
    const d = new Date(ts);
    const diff = now.getTime() - ts;
    if (diff < 0) return '방금 전';
    if (diff < 60000) return '방금 전';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}분 전`;
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (ts >= todayStart) return `${Math.floor(diff / 3600000)}시간 전`;
    const yestStart = todayStart - 86400000;
    if (ts >= yestStart) return `어제 ${two(d.getHours())}:${two(d.getMinutes())}`;
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}월 ${d.getDate()}일 ${two(d.getHours())}:${two(d.getMinutes())}`;
    return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
  }
  function fullTime(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}. ${two(d.getMonth() + 1)}. ${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  function safeLocalGet() {
    try { return localStorage.getItem(STORAGE_KEY); } catch (e) { return null; }
  }
  function safeLocalSet(str) {
    try { localStorage.setItem(STORAGE_KEY, str); return true; } catch (e) { return false; }
  }

  // v2.1: 마지막 GPS 좌표 (state와 별도 키 — 새 GPS가 잡히기 전에 마지막 위치를 먼저 보여 주기 위함)
  function loadStoredPos() {
    try {
      const raw = localStorage.getItem(LAST_POS_KEY);
      if (!raw) return null;
      const o = JSON.parse(raw);
      const lat = Number(o && o.lat), lng = Number(o && o.lng);
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      return { lat, lng, accuracy: Number(o.accuracy) || 0, ts: Number(o.ts) || 0, restored: true };
    } catch (e) { return null; }
  }
  function saveStoredPos(pos) {
    if (!pos || !isFinite(pos.lat) || !isFinite(pos.lng)) return;
    try { localStorage.setItem(LAST_POS_KEY, JSON.stringify({ lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy || 0, ts: pos.ts || Date.now() })); } catch (e) {}
  }

  /* ============================== 상태 ============================== */

  function normalizeState(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== 'object') return base;
    const out = base;
    if (raw.settings && typeof raw.settings === 'object') {
      const s = raw.settings;
      out.settings.theme = s.theme === 'light' ? 'light' : 'dark';
      out.settings.tmapKey = typeof s.tmapKey === 'string' ? s.tmapKey : '';
      out.settings.provider = PROVIDERS[s.provider] ? s.provider : 'tmap';
      out.settings.traffic = !!s.traffic;
      // v2: 라라 음성 안내(TTS) — 저장값이 없으면 기본 켜짐
      out.settings.tts = s.tts === undefined || s.tts === null ? true : !!s.tts;
    }
    if (Array.isArray(raw.memos)) {
      out.memos = raw.memos.filter((m) => m && typeof m === 'object').map((m) => ({
        id: m.id || uid(),
        name: typeof m.name === 'string' ? m.name : '',
        car: typeof m.car === 'string' ? m.car : '',
        time: typeof m.time === 'string' ? m.time : '',
        text: typeof m.text === 'string' ? m.text : '',
        done: !!m.done,
        createdAt: Number(m.createdAt) || Date.now()
      }));
    }
    if (Array.isArray(raw.favorites) && raw.favorites.length) {
      const defs = defaultFavorites();
      const stored = raw.favorites.filter((f) => f && typeof f === 'object').map((f) => ({
        id: f.id || uid(),
        slot: ['home', 'work', 'dealer'].includes(f.slot) ? f.slot : null,
        label: typeof f.label === 'string' && f.label.trim() ? f.label.trim() : '자주 가는 곳',
        address: typeof f.address === 'string' ? f.address : '',
        lat: Number.isFinite(Number(f.lat)) && f.lat !== null && f.lat !== '' ? Number(f.lat) : null,
        lng: Number.isFinite(Number(f.lng)) && f.lng !== null && f.lng !== '' ? Number(f.lng) : null,
        icon: typeof f.icon === 'string' && f.icon ? f.icon : (f.slot ? 'i-star' : 'i-star'),
        placeholder: typeof f.placeholder === 'string' && f.placeholder ? f.placeholder : '주소를 등록하세요'
      }));
      // 기본 3개(집·회사·전시장) 슬롯은 항상 유지
      defs.forEach((d) => {
        if (!stored.some((s) => s.slot === d.slot)) stored.push(d);
        else {
          const cur = stored.find((s) => s.slot === d.slot);
          cur.label = d.label; cur.icon = d.icon; cur.placeholder = d.placeholder;
        }
      });
      out.favorites = stored;
    }
    if (Array.isArray(raw.recents)) {
      out.recents = raw.recents.filter((r) => r && typeof r === 'object' && isFinite(Number(r.lat)) && isFinite(Number(r.lng))).map((r) => ({
        id: r.id || uid(),
        name: typeof r.name === 'string' ? r.name : '목적지',
        address: typeof r.address === 'string' ? r.address : '',
        lat: Number(r.lat), lng: Number(r.lng),
        ts: Number(r.ts) || Date.now()
      })).slice(0, 10);
    }
    if (Array.isArray(raw.apps)) {
      const defs = defaultApps();
      const stored = raw.apps.filter((a) => a && typeof a === 'object' && a.url).map((a) => ({
        id: a.id || uid(),
        title: typeof a.title === 'string' && a.title.trim() ? a.title.trim() : '앱',
        subtitle: typeof a.subtitle === 'string' ? a.subtitle : '',
        url: normalizeUrl(a.url) || a.url,
        icon: typeof a.icon === 'string' && a.icon ? a.icon : 'i-link',
        tint: TINTS.includes(a.tint) ? a.tint : 'slate',
        custom: !!a.custom
      }));
      defs.forEach((d) => { if (!stored.some((s) => s.id === d.id)) stored.unshift(d); });
      out.apps = stored;
    }
    return out;
  }

  let state = normalizeState((() => {
    const raw = safeLocalGet();
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  })());

  function saveState() {
    if (!safeLocalSet(JSON.stringify(state))) {
      showToast('저장 공간을 쓸 수 없어 지금 변경을 저장하지 못했어요. (브라우저 개인정보 보호 모드 확인)', { warn: true, ms: 3800 });
    }
  }

  /* ============================== 토스트 ============================== */

  let toastTimer = null;
  function showToast(msg, opts) {
    const o = opts || {};
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-warn', !!o.warn);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), o.ms || 2600);
  }

  /* ============================== 확인 모달 ============================== */

  let confirmResolve = null;
  function confirmDialog(opts) {
    const o = opts || {};
    return new Promise((resolve) => {
      confirmResolve = resolve;
      $('#confirmTitle').textContent = o.title || '확인';
      $('#confirmMsg').textContent = o.message || '';
      $('#confirmOk').textContent = o.okText || '확인';
      $('#confirmOk').classList.toggle('danger', o.danger !== false);
      $('#confirmOk').classList.toggle('primary', o.danger === false);
      $('#confirmModal').hidden = false;
      $('#confirmCancel').focus();
    });
  }
  function closeConfirm(result) {
    $('#confirmModal').hidden = true;
    const r = confirmResolve; confirmResolve = null;
    if (r) r(result);
  }

  /* ============================== 상단 상태바 ============================== */

  function tickClock() {
    const now = new Date();
    const desk = $('#statusClockDesk'); if (desk) desk.textContent = fmtClock12(now);
    const mob = $('#statusClockMob'); if (mob) mob.textContent = fmtClock24(now);
    const hc = $('#homeClock'); if (hc) hc.textContent = fmtClock24(now);
    const hs = $('#homeSeconds'); if (hs) hs.textContent = two(now.getSeconds());
    const hd = $('#homeDate'); if (hd) hd.textContent = `${now.getFullYear()}년 ${fmtDate(now)}`;
    const hg = $('#homeGreeting');
    if (hg) {
      const h = now.getHours();
      let g = '좋은 아침이에요';
      if (h < 5) g = '늦은 밤에도 수고 많으세요';
      else if (h < 11) g = '좋은 아침이에요';
      else if (h < 17) g = '좋은 오후예요';
      else if (h < 22) g = '좋은 저녁이에요';
      else g = '밤길 운전 조심하세요';
      hg.textContent = g;
    }
  }

  function updateOnline() {
    const pill = $('#onlinePill');
    const text = $('#onlineText');
    if (!pill || !text) return;
    const on = navigator.onLine !== false;
    pill.classList.toggle('is-offline', !on);
    text.textContent = on ? '온라인' : '오프라인';
    pill.setAttribute('aria-label', on ? '온라인 상태' : '오프라인 상태');
    pill.title = on ? '인터넷에 연결돼 있어요' : '인터넷 연결이 끊겼어요';
  }

  async function initBattery() {
    const pill = $('#batteryPill');
    if (!pill) return;
    if (typeof navigator.getBattery !== 'function') {
      pill.hidden = true;
      return;
    }
    try {
      const battery = await navigator.getBattery();
      const render = () => {
        const pct = Math.round((battery.level || 0) * 100);
        const charging = !!battery.charging;
        $('#batteryText').textContent = `배터리 ${pct}%${charging ? ' · 충전 중' : ''}`;
        $('#batteryTextMob').textContent = `${pct}%${charging ? '⚡' : ''}`;
        pill.title = `배터리 ${pct}%${charging ? ' · 충전 중' : ''}`;
      };
      render();
      battery.addEventListener('levelchange', render);
      battery.addEventListener('chargingchange', render);
    } catch (e) {
      pill.hidden = true;
    }
  }

  function applyTheme() {
    const theme = state.settings.theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#eef2fa' : '#060a15');
    $$('#modalThemeGroup .seg-btn').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.setTheme === theme)));
    updateLeafletTheme();
  }

  function toggleTheme() {
    state.settings.theme = state.settings.theme === 'light' ? 'dark' : 'light';
    saveState();
    applyTheme();
  }

  function updateFullscreenUI() {
    document.documentElement.classList.toggle('is-fullscreen', !!document.fullscreenElement);
    const btn = $('#fullscreenToggle');
    if (btn) btn.setAttribute('aria-label', document.fullscreenElement ? '전체화면 나가기' : '전체화면 전환');
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        if (!document.documentElement.requestFullscreen) throw new Error('unsupported');
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (e) {
      showToast('이 브라우저에서는 전체화면을 쓸 수 없어요. (아이폰 사파리는 홈 화면에 추가해 전체 화면으로 열 수 있어요)', { warn: true, ms: 3400 });
    }
  }

  /* ============================== 탭 이동 ============================== */

  let currentTab = 'home';
  function setTab(tab) {
    if (!['home', 'nav', 'memo', 'apps', 'guide'].includes(tab)) tab = 'home';
    currentTab = tab;
    $$('.view').forEach((v) => v.classList.toggle('is-active', v.dataset.view === tab));
    $$('.dock-btn').forEach((b) => {
      const active = b.dataset.tab === tab;
      b.classList.toggle('is-active', active);
      if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (tab === 'nav') {
      ensureMapReady();
      scheduleMapResize();
    } else if (tab === 'guide') {
      renderStats();
    } else if (tab === 'memo') {
      renderMemos();
    } else if (tab === 'home') {
      // v2: 홈 미니 지도 — 숨겨진 동안엔 크기를 못 재므로 홈으로 올 때 초기화/리사이즈
      if (!miniState.initialized || miniState.stale) initMiniMap();
      else scheduleMiniResize();
      // v2.1: 길안내 중 홈으로 돌아오면 미니 지도에 경로선을 다시 맞춰 그린다
      if (guidance.active && guidance.route) {
        setTimeout(() => { if (guidance.active && guidance.route) drawMiniRoute(guidance.route); }, 220);
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ============================== 자주 가는 곳 ============================== */

  function resolveFav(fav) {
    if (!fav) return null;
    if (fav.slot === 'dealer' && !String(fav.address || '').trim()) {
      return { name: DEALER.name, address: DEALER.address, lat: DEALER.lat, lng: DEALER.lng, isDefaultDealer: true };
    }
    const address = String(fav.address || '').trim();
    if (!address) return null;
    const hasCoord = Number.isFinite(fav.lat) && Number.isFinite(fav.lng) && fav.lat !== null && fav.lng !== null;
    return {
      name: fav.slot === 'dealer' ? (fav.label || '전시장') : (fav.label || address),
      address,
      lat: hasCoord ? fav.lat : null,
      lng: hasCoord ? fav.lng : null,
      isDefaultDealer: false
    };
  }

  function favItemHtml(fav) {
    const r = resolveFav(fav);
    const shown = r ? r.address : (fav.placeholder || '주소를 등록하세요');
    const isEmpty = !r;
    return `<div class="fav-item${isEmpty ? ' is-empty' : ''}" data-fav-item="${esc(fav.id)}">
      <button type="button" class="fav-main" data-fav-go="${esc(fav.id)}" title="${esc(r ? r.name + '으로 길안내' : '주소 등록하기')}">
        <span class="fav-icon"><svg class="ic" aria-hidden="true"><use href="#${esc(fav.icon || 'i-star')}"/></svg></span>
        <span class="fav-info">
          <strong>${esc(fav.label)}</strong>
          <span>${esc(shown)}</span>
        </span>
      </button>
      <button type="button" class="icon-btn tiny" data-fav-edit="${esc(fav.id)}" aria-label="${esc(fav.label)} 주소 편집" title="편집">
        <svg class="ic" aria-hidden="true"><use href="#i-edit"/></svg>
      </button>
    </div>`;
  }

  function renderFavorites() {
    const home = $('#homeFavorites');
    const list = $('#favList');
    if (home) home.innerHTML = state.favorites.map(favItemHtml).join('');
    if (list) list.innerHTML = state.favorites.map(favItemHtml).join('');
  }

  let editingFavId = null;
  function openFavModal(id) {
    editingFavId = id || null;
    const modal = $('#favModal');
    const fav = id ? state.favorites.find((f) => f.id === id) : null;
    const title = $('#favModalTitle');
    const labelWrap = $('#favLabelWrap');
    const labelInput = $('#favLabelInput');
    const addrInput = $('#favAddressInput');
    const hint = $('#favModalHint');
    const delBtn = $('#favDeleteBtn');
    if (fav) {
      title.textContent = fav.slot ? `${fav.label} 등록·수정` : '자주 가는 곳 수정';
      labelWrap.hidden = !!fav.slot;
      labelInput.value = fav.slot ? '' : fav.label;
      addrInput.value = fav.address || '';
      addrInput.placeholder = fav.placeholder || '주소를 입력하세요';
      if (fav.slot === 'dealer') {
        hint.textContent = '비워 두면 기본 전시장(현대자동차 어등대리점 · 광주 광산구 무진대로 236)으로 길안내해요.';
      } else {
        hint.textContent = '주소를 저장하면 지도에서 찾아 좌표까지 함께 기억해 둬요.';
      }
      const isClearedDefault = !!fav.slot && !String(fav.address || '').trim();
      delBtn.hidden = isClearedDefault;
      delBtn.innerHTML = fav.slot
        ? '<svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg>주소 지우기'
        : '<svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg>삭제';
    } else {
      title.textContent = '자주 가는 곳 추가';
      labelWrap.hidden = false;
      labelInput.value = '';
      addrInput.value = '';
      addrInput.placeholder = '예: 현대자동차 서비스센터, 거래처 주소';
      hint.textContent = '주소를 저장하면 지도에서 찾아 좌표까지 함께 기억해 둬요.';
      delBtn.hidden = true;
    }
    modal.hidden = false;
    setTimeout(() => { (fav && fav.slot ? addrInput : labelInput).focus(); }, 40);
  }
  function closeFavModal() { $('#favModal').hidden = true; editingFavId = null; }

  function saveFavFromModal() {
    const labelInput = $('#favLabelInput');
    const addrInput = $('#favAddressInput');
    const address = addrInput.value.trim();

    if (!editingFavId) {
      const label = labelInput.value.trim() || address;
      if (!address) { showToast('주소나 장소명을 입력해 주세요.', { warn: true }); addrInput.focus(); return; }
      if (!labelInput.value.trim()) labelInput.value = address;
      const fav = { id: 'fav-' + uid(), slot: null, label: label.slice(0, 24), address, lat: null, lng: null, icon: 'i-star', placeholder: '주소를 등록하세요' };
      state.favorites.push(fav);
      saveState(); renderFavorites(); closeFavModal();
      showToast(`‘${fav.label}’을(를) 자주 가는 곳에 추가했어요. 주소를 확인하는 중…`);
      geocodeAddress(address).then((g) => {
        if (!g) { showToast(`‘${fav.label}’ 주소를 지도에서 찾지 못했어요. 주소를 조금 더 자세히 적어 주세요.`, { warn: true, ms: 3600 }); return; }
        fav.lat = g.lat; fav.lng = g.lng;
        saveState();
      });
      return;
    }

    const fav = state.favorites.find((f) => f.id === editingFavId);
    if (!fav) { closeFavModal(); return; }
    if (!address && fav.slot !== 'dealer') {
      showToast('주소를 입력해 주세요.', { warn: true }); addrInput.focus(); return;
    }
    if (!fav.slot) {
      const label = labelInput.value.trim() || address;
      fav.label = label.slice(0, 24);
    }
    const changed = address !== (fav.address || '');
    fav.address = address;
    if (changed || fav.lat === undefined) { fav.lat = null; fav.lng = null; }
    saveState(); renderFavorites(); closeFavModal();
    if (fav.slot === 'dealer' && !address) {
      showToast('기본 전시장(현대자동차 어등대리점)으로 길안내해요.');
      return;
    }
    showToast('자주 가는 곳을 저장했어요.');
    if (address && fav.lat === null) {
      geocodeAddress(address).then((g) => {
        if (!g) { showToast(`주소를 지도에서 찾지 못했어요. ‘${fav.label}’ 주소를 확인해 주세요.`, { warn: true, ms: 3400 }); return; }
        fav.lat = g.lat; fav.lng = g.lng;
        saveState();
      });
    }
  }

  async function deleteFavFromModal() {
    if (!editingFavId) return;
    const fav = state.favorites.find((f) => f.id === editingFavId);
    if (!fav) { closeFavModal(); return; }
    if (fav.slot) {
      fav.address = ''; fav.lat = null; fav.lng = null;
      saveState(); renderFavorites(); closeFavModal();
      showToast(`${fav.label} 주소를 지웠어요.`);
      return;
    }
    const ok = await confirmDialog({ title: '자주 가는 곳 삭제', message: `‘${fav.label}’을(를) 자주 가는 곳에서 삭제할까요?`, okText: '삭제' });
    if (!ok) return;
    state.favorites = state.favorites.filter((f) => f.id !== fav.id);
    saveState(); renderFavorites(); closeFavModal();
    showToast('자주 가는 곳에서 삭제했어요.');
  }

  async function favGo(id) {
    const fav = state.favorites.find((f) => f.id === id);
    if (!fav) return;
    const r = resolveFav(fav);
    if (!r) {
      showToast(`${fav.label} 주소를 먼저 등록해 주세요.`, { warn: true });
      openFavModal(id);
      return;
    }
    // v2.1: 홈에서 눌렀으면 내비 탭으로 넘기지 않고 홈 미니 지도 안에 바로 경로를 그린다
    if (currentTab === 'nav' && !mapState.initialized) { ensureMapReady(); await wait(60); }
    if (Number.isFinite(r.lat) && Number.isFinite(r.lng) && r.lat !== null && r.lng !== null) {
      selectDestination({ name: r.name, address: r.address, lat: r.lat, lng: r.lng }, { skipSpeak: true });
      launchGuidance();
      return;
    }
    showToast(`‘${fav.label}’ 주소를 찾고 있어요…`);
    const g = await geocodeAddress(r.address);
    if (!g) {
      showToast(`‘${fav.label}’ 주소를 찾지 못했어요. 주소를 조금 더 자세히 등록해 주세요.`, { warn: true, ms: 3600 });
      openFavModal(id);
      return;
    }
    fav.lat = g.lat; fav.lng = g.lng; saveState();
    selectDestination({ name: fav.label || g.name || r.name, address: r.address, lat: g.lat, lng: g.lng }, { skipSpeak: true });
    launchGuidance();
  }

  /* ============================== 상담 메모 ============================== */

  function memoItemHtml(m) {
    const tags = [];
    if (m.name) tags.push(`<span class="tag name">${esc(m.name)}</span>`);
    if (m.car) tags.push(`<span class="tag car">${esc(m.car)}</span>`);
    if (m.time) tags.push(`<span class="tag time">${esc(m.time)}</span>`);
    return `<li class="memo-item${m.done ? ' is-done' : ''}" data-memo-id="${esc(m.id)}">
      <button type="button" class="memo-check" data-memo-toggle="${esc(m.id)}" aria-pressed="${m.done}" aria-label="${m.done ? '미완료로 되돌리기' : '완료로 표시'}" title="${m.done ? '완료됨' : '완료 체크'}">
        <svg class="ic" aria-hidden="true"><use href="#i-check"/></svg>
      </button>
      <div class="memo-body">
        ${tags.length ? `<div class="memo-tags">${tags.join('')}</div>` : ''}
        ${m.text ? `<p class="memo-text">${esc(m.text)}</p>` : ''}
        <div class="memo-meta" title="${esc(fullTime(m.createdAt))}">${esc(friendlyTime(m.createdAt))} 저장</div>
      </div>
      <button type="button" class="icon-btn tiny memo-del" data-memo-del="${esc(m.id)}" aria-label="메모 삭제" title="삭제">
        <svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg>
      </button>
    </li>`;
  }

  function renderMemos() {
    const list = $('#memoList');
    const count = $('#memoCount');
    const total = state.memos.length;
    const pending = state.memos.filter((m) => !m.done).length;
    if (count) count.textContent = total ? `전체 ${total}건 · 남은 할 일 ${pending}건` : '전체 0건';
    if (list) {
      if (!total) {
        list.innerHTML = '<li class="empty">아직 메모가 없어요. 위에 고객 이름·차종·약속 시간을 적고 ‘저장’을 눌러 보세요.<br>적어 둔 메모는 이 기기에 자동 저장돼요.</li>';
      } else {
        const sorted = state.memos.slice().sort((a, b) => b.createdAt - a.createdAt);
        const pendingList = sorted.filter((m) => !m.done);
        const doneList = sorted.filter((m) => m.done);
        list.innerHTML = pendingList.map(memoItemHtml).join('') + doneList.map(memoItemHtml).join('');
      }
    }
    renderMemoPeek();
    renderStats();
  }

  function renderMemoPeek() {
    const countEl = $('#homeMemoCount');
    const listEl = $('#homeMemoList');
    if (!countEl || !listEl) return;
    const total = state.memos.length;
    const pending = state.memos.filter((m) => !m.done).slice().sort((a, b) => b.createdAt - a.createdAt);
    const done = state.memos.filter((m) => m.done).length;
    if (!total) {
      countEl.textContent = '아직 메모가 없어요';
      listEl.innerHTML = '<li class="empty">‘새 메모’를 눌러 오늘 상담할 고객을 적어 두세요. 기기에 자동 저장돼요.</li>';
      return;
    }
    countEl.textContent = pending.length
      ? `남은 할 일 ${pending.length}건 · 전체 ${total}건`
      : `모두 완료했어요 · 완료 ${done}건`;
    const show = pending.length ? pending : state.memos.slice().sort((a, b) => b.createdAt - a.createdAt);
    const top = show.slice(0, 3);
    let html = top.map((m) => {
      const meta = [m.car, m.time].filter(Boolean).join(' · ');
      return `<li>
        ${m.name ? `<span class="peek-name">${esc(m.name)}</span>` : ''}
        ${meta ? `<span class="peek-meta">${esc(meta)}</span>` : ''}
        ${m.text ? `<span class="peek-text">${esc(m.text)}</span>` : ''}
      </li>`;
    }).join('');
    if (show.length > 3) html += `<li class="peek-more" style="border:0;background:none;padding:2px 4px">+ ${show.length - 3}건 더 있어요</li>`;
    listEl.innerHTML = html;
  }

  function submitMemo(ev) {
    if (ev) ev.preventDefault();
    const name = $('#memoName').value.trim();
    const car = $('#memoCar').value.trim();
    const time = $('#memoTime').value.trim();
    const text = $('#memoText').value.trim();
    if (!name && !car && !time && !text) {
      showToast('고객 이름이나 메모 내용을 적어 주세요.', { warn: true });
      $('#memoName').focus();
      return;
    }
    const memo = { id: 'm-' + uid(), name, car, time, text, done: false, createdAt: Date.now() };
    state.memos.unshift(memo);
    saveState();
    $('#memoName').value = ''; $('#memoCar').value = ''; $('#memoTime').value = ''; $('#memoText').value = '';
    renderMemos();
    showToast('상담 메모를 저장했어요. 기기에 자동 저장됐어요.');
    speak('상담 메모에 저장했습니다.');
    $('#memoName').focus();
  }

  function toggleMemo(id) {
    const m = state.memos.find((x) => x.id === id);
    if (!m) return;
    m.done = !m.done;
    saveState(); renderMemos();
  }

  function deleteMemo(id) {
    const m = state.memos.find((x) => x.id === id);
    if (!m) return;
    state.memos = state.memos.filter((x) => x.id !== id);
    saveState(); renderMemos();
    showToast('메모를 삭제했어요.');
  }

  function buildMemoCopyText() {
    const now = new Date();
    const head = `[플레오스 패드 상담 메모] ${now.getFullYear()}. ${two(now.getMonth() + 1)}. ${two(now.getDate())} ${fmtClock12(now)}`;
    const sorted = state.memos.slice().sort((a, b) => b.createdAt - a.createdAt);
    const pending = sorted.filter((m) => !m.done);
    const done = sorted.filter((m) => m.done);
    const line = (m, i) => {
      const tags = [m.name, m.car, m.time].filter(Boolean).join(' / ');
      const first = `${i + 1}. ${tags || '(제목 없음)'}`;
      return m.text ? `${first}\n   ${m.text.replace(/\n/g, '\n   ')}` : first;
    };
    const parts = [head, ''];
    if (pending.length) {
      parts.push(`■ 할 일 (${pending.length})`);
      pending.forEach((m, i) => parts.push(line(m, i)));
      parts.push('');
    }
    if (done.length) {
      parts.push(`□ 완료 (${done.length})`);
      done.forEach((m, i) => parts.push(line(m, i)));
    }
    return parts.join('\n').trim();
  }

  async function copyMemoText() {
    if (!state.memos.length) { showToast('복사할 메모가 없어요.', { warn: true }); return; }
    const text = buildMemoCopyText();
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.top = '-9999px'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, ta.value.length);
        ok = document.execCommand('copy');
        ta.remove();
      } catch (e) { ok = false; }
    }
    showToast(ok ? `상담 메모 ${state.memos.length}건을 복사했어요. 카톡에 붙여넣어 보세요.` : '복사하지 못했어요. 브라우저가 클립보드 접근을 막았어요.', { warn: !ok, ms: 3200 });
  }

  async function clearDoneMemos() {
    const done = state.memos.filter((m) => m.done);
    if (!done.length) { showToast('완료된 메모가 없어요.'); return; }
    const ok = await confirmDialog({ title: '완료 항목 지우기', message: `완료로 표시된 메모 ${done.length}건을 지울까요?`, okText: '지우기' });
    if (!ok) return;
    state.memos = state.memos.filter((m) => !m.done);
    saveState(); renderMemos();
    showToast('완료된 메모를 지웠어요.');
  }

  async function clearAllMemos() {
    if (!state.memos.length) { showToast('지울 메모가 없어요.'); return; }
    const ok = await confirmDialog({ title: '상담 메모 전체 삭제', message: `메모 ${state.memos.length}건을 모두 지울까요? 되돌릴 수 없어요.`, okText: '전체 삭제' });
    if (!ok) return;
    state.memos = [];
    saveState(); renderMemos();
    showToast('상담 메모를 모두 지웠어요.');
  }

  /* ============================== 라라 음성 비서 (음성 검색 · TTS) ============================== */

  // --- 음성 안내(TTS, window.speechSynthesis · 무료) ---
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  function speechSupported() { return !!SpeechRec; }
  function ttsSupported() { return typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined'; }

  let koVoice = null;
  function pickKoVoice() {
    if (!ttsSupported()) return null;
    try {
      const vs = window.speechSynthesis.getVoices() || [];
      if (!vs.length) return null;
      if (koVoice && vs.indexOf(koVoice) !== -1) return koVoice;
      koVoice = vs.find((v) => /^ko([-_]|$)/i.test(v.lang) && /female|여성|유나|지민|선희|heami|yuna/i.test(v.name))
        || vs.find((v) => /^ko([-_]|$)/i.test(v.lang)) || null;
      return koVoice;
    } catch (e) { return null; }
  }
  if (ttsSupported()) {
    try { window.speechSynthesis.addEventListener('voiceschanged', () => { koVoice = null; pickKoVoice(); }); } catch (e) {}
  }

  function speak(text) {
    if (state.settings.tts === false) return false;
    if (!ttsSupported() || !text) return false;
    try {
      window.speechSynthesis.cancel();
      const u = new window.SpeechSynthesisUtterance(String(text));
      u.lang = 'ko-KR'; u.rate = 1.04; u.pitch = 1; u.volume = 1;
      const v = pickKoVoice(); if (v) u.voice = v;
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) { return false; }
  }
  function stopSpeaking() {
    try { if (ttsSupported()) window.speechSynthesis.cancel(); } catch (e) {}
  }

  function updateTtsUI() {
    const on = state.settings.tts !== false;
    $$('[data-tts-toggle]').forEach((sw) => sw.setAttribute('aria-checked', String(on)));
    const st = $('#guideTtsState');
    if (st) st.textContent = on ? '켜짐' : '꺼짐';
    const test = $('#guideTtsTest');
    if (test) test.disabled = !on || !ttsSupported();
    const hint = $('#guideTtsHint');
    if (hint) {
      hint.textContent = !ttsSupported()
        ? '이 브라우저는 음성 합성(TTS)을 지원하지 않아요.'
        : (on ? '목적지 선택·길안내 시작·상담 메모 저장 때 짧게 말해줘요. (한국어 · 기본 켜짐)' : '음성 안내가 꺼져 있어요. 켜면 목적지 선택·길안내 시작·메모 저장을 말로 알려줘요.');
    }
  }

  function setTts(on, opts) {
    const o = opts || {};
    const next = !!on;
    const changed = (state.settings.tts !== false) !== next;
    state.settings.tts = next;
    saveState();
    updateTtsUI();
    if (!next) stopSpeaking();
    if (o.announce || changed) {
      showToast(next ? '라라 음성 안내를 켰어요.' : '라라 음성 안내를 껐어요.');
      if (next && o.announce) speak('라라 음성 안내를 켰습니다.');
    }
  }

  // --- 음성 인식 (Web Speech API, 무료 · API 키 불필요) ---
  const voice = { rec: null, listening: false, source: '', cancelled: false, finalText: '' };

  function setListeningUI(on, interim) {
    document.body.classList.toggle('is-listening', !!on);
    $$('[data-voice]').forEach((b) => {
      const isThis = !!on && b.dataset.voice === voice.source;
      b.classList.toggle('is-listening', isThis);
      b.setAttribute('aria-pressed', String(isThis));
    });
    const hud = $('#voiceHud'); if (hud) hud.hidden = !on;
    const text = $('#voiceHudText');
    if (text) text.textContent = on ? (interim ? `“${interim}”` : '말씀해 주세요 · 예: “근처 주유소”, “어등대리점”, “메모 홍길동 상담”') : '';
    const hs = $('#homeVoiceStrong'); if (hs) hs.textContent = on ? '라라가 듣고 있어요…' : '라라 음성 검색';
    const hsub = $('#homeVoiceSub'); if (hsub) hsub.textContent = on ? (interim || '말씀해 주세요…') : '“근처 주유소” · “어등대리점” · “메모 홍길동 상담”';
    const nav = $('#navVoiceBtn');
    if (nav) {
      nav.title = on ? '라라가 듣고 있어요…' : '라라 음성 검색 (누르고 말하세요)';
      nav.setAttribute('aria-label', on ? '라라가 듣고 있어요… 음성 검색 중' : '라라 음성 검색');
    }
  }

  function cancelVoice() {
    voice.cancelled = true;
    try { if (voice.rec) voice.rec.abort(); } catch (e) {}
    voice.listening = false; voice.rec = null;
    setListeningUI(false, '');
  }

  function startVoice(source) {
    if (!speechSupported()) {
      showToast('이 브라우저는 음성 인식을 지원하지 않아요. 크롬·엣지·삼성 인터넷에서 쓸 수 있어요. (검색창에 직접 입력해도 돼요)', { warn: true, ms: 4200 });
      return;
    }
    if (voice.listening) { cancelVoice(); return; }
    stopSpeaking();
    let rec;
    try { rec = new SpeechRec(); } catch (e) {
      showToast('음성 인식을 시작하지 못했어요. 잠시 후 다시 눌러 주세요.', { warn: true });
      return;
    }
    voice.rec = rec; voice.source = source || ''; voice.listening = true; voice.cancelled = false; voice.finalText = '';
    let settled = false; let finalText = ''; let lastShown = '';
    const finishUI = () => { voice.listening = false; if (voice.rec === rec) voice.rec = null; setListeningUI(false, ''); };
    try { rec.lang = 'ko-KR'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1; } catch (e) {}
    rec.onstart = () => { if (!voice.cancelled) setListeningUI(true, ''); };
    rec.onresult = (ev) => {
      let interim = '', fin = '';
      try {
        const start = typeof ev.resultIndex === 'number' ? ev.resultIndex : 0;
        for (let i = start; i < ev.results.length; i++) {
          const r = ev.results[i]; const t = r && r[0] ? String(r[0].transcript || '') : '';
          if (r && r.isFinal) fin += t; else interim += t;
        }
      } catch (e) {}
      const shown = (fin || interim).trim();
      if (shown) { lastShown = shown; setListeningUI(true, shown); }
      if (fin.trim()) { finalText = fin.trim(); try { rec.stop(); } catch (e) {} }
    };
    rec.onerror = (ev) => {
      if (settled) return; settled = true;
      finishUI();
      const code = ev && ev.error ? ev.error : '';
      if (code === 'aborted' || voice.cancelled) { voice.cancelled = false; return; }
      let msg = '음성 인식에 문제가 생겼어요. 다시 시도해 주세요.';
      if (code === 'not-allowed' || code === 'service-not-allowed') msg = '마이크 권한이 거부됐어요. 주소창 왼쪽의 마이크 아이콘에서 ‘허용’으로 바꾼 뒤 다시 눌러 주세요.';
      else if (code === 'no-speech') msg = '라라가 잘 듣지 못했어요. 마이크를 누르고 조금 더 가까이서 말해 주세요.';
      else if (code === 'audio-capture') msg = '마이크를 찾을 수 없어요. 마이크가 연결돼 있는지 확인해 주세요.';
      else if (code === 'network') msg = '음성 인식 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.';
      else if (code === 'language-not-supported') msg = '이 브라우저에서는 한국어 음성 인식을 지원하지 않아요.';
      showToast(msg, { warn: true, ms: 4200 });
    };
    rec.onend = () => {
      if (settled) return; settled = true;
      finishUI();
      if (voice.cancelled) { voice.cancelled = false; return; }
      const text = (finalText || voice.finalText || lastShown || '').trim();
      voice.finalText = '';
      if (!text) { showToast('라라가 듣지 못했어요. 마이크를 누르고 다시 말씀해 주세요.', { warn: true, ms: 3200 }); return; }
      handleVoiceCommand(text);
    };
    setListeningUI(true, '');
    try { rec.start(); } catch (e) {
      settled = true;
      if (voice.rec === rec) voice.rec = null;
      voice.listening = false;
      setListeningUI(false, '');
      showToast('음성 인식을 시작하지 못했어요. 잠시 후 다시 눌러 주세요.', { warn: true });
    }
  }

  // --- 음성 명령 파싱 (라라 호출어 제거 → 메모 / 주변 / 자주 가는 곳 / 목적지 검색) ---
  const VOICE_WAKE_RE = /^\s*(?:헤이\s+|hey\s+)?(?:라라(?:야|아|님|씨)\s*|라라(?=\s|$|[,!.?~…-]))[\s,!.?~…-]*/i;

  function compactKo(s) {
    return String(s || '').replace(/[\s,!.?~…"'“”‘’·:;\-]/g, '');
  }

  function cleanMemoContent(s) {
    let t = String(s || '').trim().replace(/^[:：,\-]\s*/, '');
    t = t.replace(/\s*(?:라고|이라고)?\s*(?:적어\s*줘|적어|저장해\s*줘|저장해|저장|남겨\s*줘|남겨|기록해\s*줘|기록해|해\s*줘|해놔|해둬|해)$/, '').trim();
    t = t.replace(/^(?:좀|하나\s*만|하나)\s+/, '').trim();
    return t;
  }

  function parseMemoIntent(q) {
    const t = String(q || '').trim();
    if (/^(?:상담\s*)?메모(?:\s*(?:해\s*줘|해|해놔|해둬|저장해?\s*줘?|남겨\s*줘?|적어\s*줘?|기록해?\s*줘?))?$/.test(t)) return '';
    let m = t.match(/^(?:상담\s*메모|메모)(?:\s*[:：,\-]\s*|\s+)(.+)$/);
    if (m) return cleanMemoContent(m[1]);
    m = t.match(/^(.+?)\s*(?:상담\s*)?메모\s*(?:해\s*줘|해|해놔|해둬|저장해\s*줘|저장|남겨\s*줘|남겨|적어\s*줘|적어|기록해\s*줘|기록해)?$/);
    if (m) return cleanMemoContent(m[1]);
    return null;
  }

  function detectNearbyIntent(q) {
    const rules = [
      ['ev', /(?:전기\s*차?|급속|완속|전기)?\s*충전\s*소?|전기\s*차|충전기/],
      ['fuel', /주유\s*소|주유|기름\s*(?:넣|주)|주입/],
      ['service', /서비스\s*센?터|정비\s*소|정비\s*센?터|카\s*센?터|블루핸즈|수리/],
      ['parking', /주차\s*장|주차/],
      ['cafe', /카페|커피/],
      ['food', /맛집|식당|밥집|음식점|점심|저녁|아침/],
      ['store', /편의점|편의\s*점/]
    ];
    const t = String(q || '').replace(/[?!.,~]/g, ' ').replace(/\s+/g, ' ').trim();
    for (const [kind, re] of rules) {
      if (!re.test(t)) continue;
      let rest = t.replace(re, ' ');
      rest = rest.replace(/(?:근처|주변|가까운|가까이|근방|제일|가장|좀|여기|현재|우리|찾아\s*줘|찾아|보여\s*줘|보여|알려\s*줘|알려|검색\s*해\s*줘|검색해|검색|열어\s*줘|열어|해\s*줘|해|줘|갈래|가자|가\s*줘|데려가\s*줘|으로|로|에\s*있는|있는|어디\s*있어|어디|있어|에)/g, ' ');
      rest = rest.replace(/[\s,!.?~]/g, '');
      if (rest.length === 0) return kind;
    }
    return null;
  }

  function detectFavoriteIntent(q) {
    const t = compactKo(q);
    if (!t) return null;
    const suffixes = ['으로가줘', '로가줘', '으로가자', '로가자', '으로가', '로가', '가줘', '가자', '갈래', '출발', '길안내해줘', '길안내시작', '길안내', '안내해줘', '안내시작', '안내', '데려다줘', '데려가줘', '이동', '선택', '골라줘', '골라', '찾아줘', '보여줘', '열어줘', '열어', '으로', '로', '에', '까지', '가', '해줘'].sort((a, b) => b.length - a.length);
    let core = t;
    let changed = true;
    while (changed) {
      changed = false;
      for (const suf of suffixes) {
        if (core.length > suf.length && core.endsWith(suf)) { core = core.slice(0, -suf.length); changed = true; break; }
      }
    }
    for (const fav of state.favorites) {
      const names = [fav.label];
      if (fav.slot === 'dealer') names.push('어등대리점', '현대자동차어등대리점', '현대어등대리점', '어등', '대리점', '전시장', '매장');
      for (const n of names) {
        const c = compactKo(n);
        if (c && core === c) return fav;
      }
    }
    return null;
  }

  function addMemoFromVoice(content) {
    const text = String(content || '').trim().slice(0, 500);
    if (!text) return;
    const memo = { id: 'm-' + uid(), name: '', car: '', time: '', text, done: false, createdAt: Date.now() };
    state.memos.unshift(memo);
    saveState();
    renderMemos();
    showToast(`라라: 상담 메모에 저장했어요 — “${text.length > 40 ? text.slice(0, 40) + '…' : text}”`, { ms: 3000 });
    speak('상담 메모에 저장했습니다.');
  }

  async function handleVoiceCommand(raw) {
    const original = String(raw || '').trim();
    if (!original) { showToast('라라가 듣지 못했어요. 마이크를 누르고 다시 말해 주세요.', { warn: true }); return; }
    const q = original.replace(VOICE_WAKE_RE, '').replace(/\s+/g, ' ').trim().replace(/[.?!]+$/, '');
    if (!q) {
      showToast('라라예요. 뒤에 할 일을 말해 주세요. 예: “라라야 근처 주유소”', { ms: 3600 });
      speak('무엇을 도와드릴까요?');
      return;
    }
    // 1) 상담 메모
    const memo = parseMemoIntent(q);
    if (memo !== null) {
      if (!memo) {
        showToast('메모할 내용을 함께 말해 주세요. 예: “라라 메모 홍길동 상담”', { warn: true, ms: 3600 });
        speak('메모할 내용을 말해 주세요.');
        return;
      }
      addMemoFromVoice(memo);
      return;
    }
    // 2) 주변 검색
    const kind = detectNearbyIntent(q);
    if (kind && NEARBY[kind]) {
      const cfg = NEARBY[kind];
      showToast(`라라가 들었어요: “${original}” → 주변 ${cfg.label} 검색`);
      setTab('nav'); ensureMapReady(); scheduleMapResize();
      await wait(380);
      await doNearby(kind, { voice: true });
      return;
    }
    // 3) 자주 가는 곳 (집·회사·전시장/어등대리점)
    const fav = detectFavoriteIntent(q);
    if (fav) {
      showToast(`라라가 들었어요: “${original}” → ${fav.label}`);
      if (currentTab === 'nav' && !mapState.initialized) { ensureMapReady(); scheduleMapResize(); await wait(320); }
      await favGo(fav.id);
      return;
    }
    // 4) 그 밖의 장소·주소 → 목적지 검색
    showToast(`라라가 들었어요: “${original}” → 목적지 검색`);
    setTab('nav'); ensureMapReady(); scheduleMapResize();
    const input = $('#destInput');
    if (input) { input.value = q; const sc = $('#searchClear'); if (sc) sc.hidden = false; }
    await wait(380);
    speak('장소를 찾아볼게요.');
    await doSearch(q, { voice: true });
  }

  /* ============================== 빠른 액션 · 기본 내비 기억 ============================== */

  async function gotoTab(tab) {
    setTab(tab);
    if (tab === 'nav') { ensureMapReady(); scheduleMapResize(); }
    await wait(380);
  }

  async function quickDealer() {
    // v2.1: 지금 보고 있는 화면(홈이면 홈 미니 지도) 안에서 경로를 바로 보여준다
    const fav = state.favorites.find((f) => f.slot === 'dealer');
    if (fav) return favGo(fav.id);
    selectDestination({ name: DEALER.name, address: DEALER.address, lat: DEALER.lat, lng: DEALER.lng }, { skipSpeak: true });
    launchGuidance();
  }

  async function quickNearby(kind) {
    if (!NEARBY[kind]) return;
    await gotoTab('nav');
    await doNearby(kind);
  }

  // 기본 길안내 앱(localStorage의 state.settings.provider)을 화면 곳곳에 반영
  function updateProviderUI() {
    const p = PROVIDERS[state.settings.provider] ? state.settings.provider : 'tmap';
    const name = PROVIDERS[p].name;
    $$('#providerGroup .seg-btn').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.provider === p)));
    const label = $('#startNavLabel');
    if (label) label.textContent = `${withRo(name)} 길안내 시작`;
    const hint = $('#providerHint');
    if (hint) hint.innerHTML = `기본 내비: <strong>${esc(name)}</strong> · 한 번 고르면 이 기기에 기억돼요.`;
    const badge = $('#navDefaultBadge');
    if (badge) badge.textContent = `기본 ${name}`;
    // v2.1: 외부 내비로 넘어가는 보조 버튼 라벨도 기본 내비명을 따른다
    const miniOpen = $('#miniOpenAppBtn'); if (miniOpen) miniOpen.textContent = `${name} 앱 열기`;
    const navOpenL = $('#navOpenAppLabel'); if (navOpenL) navOpenL.textContent = `${name} 앱 열기`;
  }

  // --- TMAP REST 검색 테스트 (지도 SDK와 무관하게 검색 API 확인) ---
  async function testTmapRest() {
    const key = tmapKey();
    const out = $('#guideRestResult');
    if (!key) {
      if (out) out.textContent = 'TMAP AppKey를 먼저 저장해 주세요.';
      showToast('TMAP AppKey를 먼저 저장해 주세요.', { warn: true });
      return;
    }
    const btn = $('#guideRestTest');
    if (btn) btn.classList.add('is-busy');
    if (out) out.textContent = 'TMAP REST 검색 중… (검색어: 무진대로 236)';
    try {
      const list = await searchTmapPoi('무진대로 236', { count: 3 });
      const now = new Date();
      if (list && list.length) {
        const first = list[0];
        if (out) out.textContent = `✅ REST 검색 성공 (${fmtClock24(now)}:${two(now.getSeconds())}) · ${list.length}곳 · 첫 결과: ${first.name}${first.address ? ' — ' + first.address : ''} · 지도 SDK와 별개로 동작`;
        showToast('TMAP REST 검색이 정상 동작해요.');
      } else {
        if (out) out.textContent = `⚠️ REST 응답은 왔지만 결과가 비어 있어요 (${fmtClock24(now)}:${two(now.getSeconds())}).`;
      }
    } catch (e) {
      const now = new Date();
      const code = e && e.status ? `HTTP ${e.status}` : '네트워크 오류';
      if (out) out.textContent = `❌ REST 검색 실패 (${fmtClock24(now)}:${two(now.getSeconds())}) · ${code} — 키 권한·무료 상품 신청·도메인 등록을 확인하세요.`;
      showToast(`TMAP REST 검색 실패 (${code})`, { warn: true, ms: 3600 });
    } finally {
      if (btn) btn.classList.remove('is-busy');
    }
  }

  /* ============================== 빠른 앱 런처 ============================== */

  function normalizeUrl(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.href;
    } catch (e) { return ''; }
  }
  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }
  function tintFor(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return TINTS[h % TINTS.length];
  }

  function appCardHtml(app, manage) {
    const icon = SPRITE_ICONS.includes(app.icon) ? app.icon : 'i-link';
    const subtitle = app.subtitle || hostOf(app.url) || app.url;
    const custom = !!app.custom;
    return `<div class="app-card${manage && custom ? ' has-actions' : ''}" data-app-card="${esc(app.id)}">
      <a class="app-link" href="${esc(app.url)}" target="_blank" rel="noopener noreferrer" data-app-open="${esc(app.id)}" title="${esc(app.title)} (새 탭에서 열기)">
        <span class="app-tile tint-${esc(TINTS.includes(app.tint) ? app.tint : 'slate')}"><svg class="ic" aria-hidden="true"><use href="#${esc(icon)}"/></svg></span>
        <span class="app-info"><strong>${esc(app.title)}</strong><span>${esc(subtitle)}</span></span>
        <span class="app-ext" aria-hidden="true"><svg class="ic"><use href="#i-external"/></svg></span>
      </a>
      ${manage && custom ? `<div class="app-actions">
        <button type="button" class="icon-btn tiny" data-app-edit="${esc(app.id)}" aria-label="${esc(app.title)} 수정" title="수정"><svg class="ic" aria-hidden="true"><use href="#i-edit"/></svg></button>
        <button type="button" class="icon-btn tiny" data-app-del="${esc(app.id)}" aria-label="${esc(app.title)} 삭제" title="삭제"><svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg></button>
      </div>` : ''}
    </div>`;
  }

  function renderApps() {
    const grid = $('#appGrid');
    const home = $('#homeLauncher');
    if (grid) {
      grid.innerHTML = state.apps.length
        ? state.apps.map((a) => appCardHtml(a, true)).join('')
        : '<div class="empty" style="grid-column:1/-1">앱 카드가 없어요. 오른쪽에서 새 카드를 추가하거나 ‘기본 카드 복원’을 눌러 보세요.</div>';
    }
    if (home) home.innerHTML = state.apps.map((a) => appCardHtml(a, false)).join('');
    renderStats();
  }

  let editingAppId = null;
  function resetAppForm() {
    editingAppId = null;
    $('#appTitle').value = ''; $('#appUrl').value = ''; $('#appSubtitle').value = '';
    $('#appFormTitle').textContent = '새 앱 카드 추가';
    $('#appAddBtn').innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg>카드 추가';
    $('#appCancelBtn').hidden = true;
    $('#appFormHint').textContent = '주소는 http:// 또는 https:// 없이 적어도 자동으로 붙여요.';
  }
  function startEditApp(id) {
    const app = state.apps.find((a) => a.id === id);
    if (!app || !app.custom) return;
    editingAppId = id;
    $('#appTitle').value = app.title; $('#appUrl').value = app.url; $('#appSubtitle').value = app.subtitle || '';
    $('#appFormTitle').textContent = '앱 카드 수정';
    $('#appAddBtn').innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-check"/></svg>수정 저장';
    $('#appCancelBtn').hidden = false;
    $('#appFormHint').textContent = `‘${app.title}’ 카드를 수정하고 있어요.`;
    $('#appForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => $('#appTitle').focus(), 200);
  }

  function submitAppForm(ev) {
    if (ev) ev.preventDefault();
    const title = $('#appTitle').value.trim();
    const url = normalizeUrl($('#appUrl').value);
    const subtitle = $('#appSubtitle').value.trim();
    if (!title) { showToast('앱 이름을 입력해 주세요.', { warn: true }); $('#appTitle').focus(); return; }
    if (!url) { showToast('올바른 주소(URL)를 입력해 주세요. 예: https://www.mywebi.com', { warn: true }); $('#appUrl').focus(); return; }
    if (editingAppId) {
      const app = state.apps.find((a) => a.id === editingAppId);
      if (app) {
        app.title = title; app.url = url; app.subtitle = subtitle;
        saveState(); renderApps(); resetAppForm();
        showToast('앱 카드를 수정했어요.');
      }
      return;
    }
    const app = { id: 'app-' + uid(), title, subtitle, url, icon: 'i-link', tint: tintFor(title), custom: true };
    state.apps.push(app);
    saveState(); renderApps(); resetAppForm();
    showToast(`‘${title}’ 카드를 추가했어요.`);
  }

  async function deleteApp(id) {
    const app = state.apps.find((a) => a.id === id);
    if (!app || !app.custom) return;
    const ok = await confirmDialog({ title: '앱 카드 삭제', message: `‘${app.title}’ 카드를 삭제할까요?`, okText: '삭제' });
    if (!ok) return;
    state.apps = state.apps.filter((a) => a.id !== id);
    if (editingAppId === id) resetAppForm();
    saveState(); renderApps();
    showToast('앱 카드를 삭제했어요.');
  }

  function restoreDefaultApps() {
    const defs = defaultApps();
    let added = 0;
    defs.forEach((d) => { if (!state.apps.some((a) => a.id === d.id)) { state.apps.unshift(d); added++; } });
    saveState(); renderApps();
    showToast(added ? `기본 카드 ${added}개를 복원했어요.` : '기본 카드는 이미 모두 있어요.');
  }

  /* ============================== 최근 목적지 ============================== */

  function addRecent(place) {
    if (!place || !Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lng))) return;
    const name = String(place.name || '목적지').trim();
    const address = String(place.address || '').trim();
    const key = (name + '|' + address).toLowerCase().replace(/\s+/g, '');
    state.recents = state.recents.filter((r) => ((r.name + '|' + r.address).toLowerCase().replace(/\s+/g, '')) !== key);
    state.recents.unshift({ id: 'r-' + uid(), name, address, lat: Number(place.lat), lng: Number(place.lng), ts: Date.now() });
    state.recents = state.recents.slice(0, 10);
    saveState();
    renderRecents();
  }

  // v2.2: 홈 ‘한 번에 찾기’ 아래 최근 목적지 원터치 칩
  function homeRecentChipsHtml() {
    if (!state.recents.length) {
      return '<span class="quick-recent-empty">길안내를 시작하면 최근 목적지가 여기에 쌓여요</span>';
    }
    return state.recents.slice(0, 8).map((r) => `<button type="button" class="recent-chip" data-recent-go="${esc(r.id)}" title="${esc(r.name)}으로 길안내">
      <svg class="ic" aria-hidden="true"><use href="#i-clock"/></svg><span>${esc(r.name)}</span>
    </button>`).join('');
  }

  function renderRecents() {
    const list = $('#recentList');
    const clearBtn = $('#recentClearBtn');
    const homeWrap = $('#homeRecents');
    if (homeWrap) homeWrap.innerHTML = homeRecentChipsHtml();
    if (!list) return;
    if (clearBtn) clearBtn.hidden = !state.recents.length;
    if (!state.recents.length) {
      list.innerHTML = '<div class="empty">길안내를 시작하면 여기에 최근 목적지가 쌓여요. 다음엔 한 번만 눌러서 다시 갈 수 있어요.</div>';
      return;
    }
    list.innerHTML = state.recents.map((r) => `<div class="recent-item">
        <button type="button" class="recent-main" data-recent-go="${esc(r.id)}" title="${esc(r.name)}으로 길안내">
          <span class="fav-icon"><svg class="ic" aria-hidden="true"><use href="#i-pin"/></svg></span>
          <span class="recent-info"><strong>${esc(r.name)}</strong><span>${esc(r.address || '주소 정보 없음')}</span></span>
          <span class="recent-time">${esc(friendlyTime(r.ts))}</span>
        </button>
        <button type="button" class="icon-btn tiny" data-recent-del="${esc(r.id)}" aria-label="${esc(r.name)} 최근 목적지에서 삭제" title="삭제">
          <svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg>
        </button>
      </div>`).join('');
    renderStats();
  }

  function deleteRecent(id) {
    state.recents = state.recents.filter((r) => r.id !== id);
    saveState(); renderRecents();
  }
  async function clearRecents() {
    if (!state.recents.length) return;
    const ok = await confirmDialog({ title: '최근 목적지 전체 비우기', message: `최근 목적지 ${state.recents.length}개를 모두 지울까요?`, okText: '비우기' });
    if (!ok) return;
    state.recents = [];
    saveState(); renderRecents();
    showToast('최근 목적지를 비웠어요.');
  }

  function recentGo(id) {
    const r = state.recents.find((x) => x.id === id);
    if (!r) return;
    // v2.2: 홈 칩에서 눌렀으면 내비 탭으로 넘기지 않고 지금 화면(홈 미니 지도) 안에 경로를 그린다
    if (currentTab === 'nav' && !mapState.initialized) ensureMapReady();
    selectDestination({ name: r.name, address: r.address, lat: r.lat, lng: r.lng }, { skipSpeak: true });
    launchGuidance();
  }

  /* ============================== 통계 ============================== */

  function renderStats() {
    const el = $('#dataStats');
    if (!el) return;
    const favCount = state.favorites.filter((f) => resolveFav(f)).length;
    el.innerHTML = `
      <div class="stat"><b>${state.memos.length}</b><span>상담 메모</span></div>
      <div class="stat"><b>${favCount}<small style="font-size:11px;font-weight:600;color:var(--muted)"> / ${state.favorites.length}</small></b><span>자주 가는 곳</span></div>
      <div class="stat"><b>${state.recents.length}</b><span>최근 목적지</span></div>
      <div class="stat"><b>${state.apps.length}</b><span>앱 카드</span></div>`;
  }

  /* ============================== 지도 엔진 ============================== */

  const mapState = {
    initialized: false,
    token: 0,
    engine: 'none', // 'leaflet' | 'tmap'
    leaflet: null,
    tileLayer: null,
    leafletMarkers: null, // L.layerGroup
    tmapMarkers: [],
    tmap: null,
    routeLayer: null, // leaflet polyline
    tmapRoutePolylines: [],
    trafficGroup: null, // leaflet layerGroup
    tmapTrafficPolylines: [],
    trafficBusy: false,
    trafficTimer: null,
    trafficLastAt: 0,
    tmapStatus: 'pending', // 'pending' | 'ok' | 'failed' | 'none'
    tmapFailStage: '',   // v2: 실패 단계 (script_error/timeout/sub_script_error/sub_timeout/sdk_missing/map_create_error/render_failed)
    tmapFailCode: '',    // v2: 화면에 보여줄 진단 코드 (예: render_failed(2304ms))
    tmapFailDetail: '',
    tmapRenderMs: 0,
    lastPos: null,
    resizeTimer: null
  };

  // v2.1: 자동 GPS 위치 추적 상태
  const geo = { status: 'idle', watchId: null, follow: true, hasFix: false, lastError: '' };
  // v2.1: 인앱 길안내(작은 지도 안에서 경로선·거리·시간 표시) 상태
  const guidance = { active: false, seq: 0, route: null, dest: null };
  let routeCache = { key: '', at: 0, route: null };

  function freshMapEl() {
    const old = document.getElementById('map');
    const fresh = document.createElement('div');
    fresh.id = 'map';
    fresh.className = 'map-canvas';
    fresh.setAttribute('role', 'application');
    fresh.setAttribute('aria-label', '실시간 지도');
    old.replaceWith(fresh);
    return fresh;
  }

  // v2.2: 줌/이동 애니메이션 중에 지도를 제거하면 Leaflet transitionend가 뒤늦게 돌아 _leaflet_pos 오류가 날 수 있어
  //       애니메이션·transitionend 리스너를 먼저 정리한 뒤 제거한다.
  function safeRemoveLeaflet(map) {
    if (!map) return;
    try { if (typeof map._stop === 'function') map._stop(); } catch (e) {}
    try {
      if (map._container && map._catchTransitionEnd && window.L && L.DomEvent && typeof L.DomEvent.off === 'function') {
        L.DomEvent.off(map._container, 'transitionend', map._catchTransitionEnd, map);
      }
    } catch (e) {}
    try { map._animatingZoom = false; } catch (e) {}
    try { map.remove(); } catch (e) {}
  }

  function destroyLeaflet() {
    if (mapState.leaflet) safeRemoveLeaflet(mapState.leaflet);
    mapState.leaflet = null; mapState.tileLayer = null; mapState.leafletMarkers = null;
    mapState.routeLayer = null; mapState.trafficGroup = null; mapState._meMarker = null;
  }
  function destroyTmap() {
    try { clearTmapMarkers(); clearTmapRoute(); clearTmapTraffic(); } catch (e) {}
    mapState.tmap = null; mapState._tmapMe = null;
  }

  function clearTmapMarkers() {
    mapState.tmapMarkers.forEach((m) => { try { m.setMap(null); } catch (e) {} });
    mapState.tmapMarkers = [];
  }
  function clearTmapRoute() {
    mapState.tmapRoutePolylines.forEach((p) => { try { p.setMap(null); } catch (e) {} });
    mapState.tmapRoutePolylines = [];
  }
  function clearTmapTraffic() {
    mapState.tmapTrafficPolylines.forEach((p) => { try { p.setMap(null); } catch (e) {} });
    mapState.tmapTrafficPolylines = [];
  }

  /* ---------- v2.2: TMAP 지도 보조(줌 고정 · 내 위치 팔로우 · 로고/축척 위치 정리 · 사용자 드래그 감지) ---------- */

  // TMAP 줌은 애니메이션 중이면 setZoom을 무시할 수 있어(getZoom으로 확인 후) 잠시 뒤 한 번 더 맞춘다.
  function setTmapZoom(tmap, zoom) {
    if (!tmap || !window.Tmapv2) return;
    const z = Math.round(Number(zoom) || FOLLOW_ZOOM);
    try {
      if (typeof tmap.setZoom !== 'function') return;
      const cur = typeof tmap.getZoom === 'function' ? Number(tmap.getZoom()) : NaN;
      if (isFinite(cur) && cur === z) return;
      tmap.setZoom(z);
      setTimeout(() => {
        try {
          if (!tmap || typeof tmap.getZoom !== 'function' || typeof tmap.setZoom !== 'function') return;
          const now = Number(tmap.getZoom());
          if (isFinite(now) && now !== z) tmap.setZoom(z);
        } catch (e) {}
      }, 280);
    } catch (e) {}
  }

  // TMAP 지도를 좌표 중심으로 이동 + 줌 고정 (v2.2 주행 줌 16)
  function tmapCenterOn(tmap, pos, zoom) {
    if (!tmap || !pos || !window.Tmapv2 || !window.Tmapv2.LatLng) return;
    try {
      const ll = new window.Tmapv2.LatLng(pos.lat, pos.lng);
      if (typeof tmap.setCenter === 'function') tmap.setCenter(ll);
      else if (typeof tmap.panTo === 'function') tmap.panTo(ll);
    } catch (e) {}
    setTmapZoom(tmap, zoom);
  }

  // TMAP 지도에서 사용자가 손으로 끌면 자동 따라가기 해제 (프로그램 이동은 이벤트를 만들지 않는다)
  function bindTmapUserDrag(tmap) {
    if (!tmap || tmap.__pleosDragBound) return;
    const cb = () => onMapUserDrag();
    try {
      if (typeof tmap.addListener === 'function') {
        tmap.addListener('dragstart', cb);
        tmap.addListener('drag', cb);
        tmap.__pleosDragBound = true;
      } else if (window.Tmapv2 && window.Tmapv2.event && typeof window.Tmapv2.event.addListener === 'function') {
        window.Tmapv2.event.addListener(tmap, 'dragstart', cb);
        tmap.__pleosDragBound = true;
      }
    } catch (e) {}
  }

  // TMAP JS SDK v2는 지도 div 안에 로고(210×35, bottom:1 right:1)와 축척(64×18, bottom:10 right:20)을
  // absolute 자식으로 붙인다. 카드 모서리에 잘리고 GPS 배지와 붙어 보이므로 CSS 클래스로 위치를 정리한다.
  function tidyTmapOverlays(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    Array.from(canvas.children).forEach((el) => {
      if (!el || !el.style || el.style.position !== 'absolute') return;
      if (el.style.width === '210px' && el.style.height === '35px') el.classList.add('pleos-tmap-logo');
      else if (el.style.width === '64px' && el.style.height === '18px') el.classList.add('pleos-tmap-scale');
    });
  }

  function meMarkerOffset(size) {
    try {
      if (window.Tmapv2 && window.Tmapv2.Point) return new window.Tmapv2.Point(size / 2, size / 2);
    } catch (e) {}
    return null;
  }

  function setMapStatus(kind, text) {
    const bar = $('#mapStatus');
    const t = $('#mapStatusText');
    if (!bar || !t) return;
    t.textContent = text;
    bar.classList.toggle('is-tmap', kind === 'tmap');
    bar.classList.toggle('is-warn', kind === 'fallback' || kind === 'warn');
  }

  function updateLeafletTheme() {
    // 타일 자체는 동일하고, 다크/라이트 표현은 styles.css의 html[data-theme] 필터가 담당합니다.
    if (!mapState.leaflet) return;
    setTimeout(() => { try { mapState.leaflet.invalidateSize(); } catch (e) {} }, 60);
  }

  function initLeaflet(kind, note) {
    destroyTmap();
    destroyLeaflet();
    mapState.tmapStatus = state.settings.tmapKey.trim() ? mapState.tmapStatus : 'none';
    freshMapEl();
    if (typeof L === 'undefined') {
      setMapStatus('fallback', '지도 라이브러리를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 새로고침해 주세요.');
      return;
    }
    const center = currentDest ? { lat: currentDest.lat, lng: currentDest.lng } : (mapState.lastPos || DEFAULT_VIEW);
    // v2.2: 내 위치·목적지가 있으면 주행 줌 16으로 시작
    const startZoom = (currentDest || mapState.lastPos) ? FOLLOW_ZOOM : DEFAULT_VIEW.zoom;
    const map = L.map('map', {
      center: [center.lat, center.lng],
      zoom: startZoom,
      zoomControl: false,
      attributionControl: true
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    mapState.leaflet = map;
    mapState.engine = 'leaflet';
    mapState.leafletMarkers = L.layerGroup().addTo(map);
    mapState.tileLayer = L.tileLayer(TILE_URL, {
      maxZoom: 19, attribution: TILE_ATTR
    }).addTo(map);
    map.on('moveend', () => scheduleTrafficRefresh(500));
    map.on('dragstart', onMapUserDrag);
    setTimeout(() => { try { map.invalidateSize(); } catch (e) {} }, 80);
    if (kind === 'base') setMapStatus('base', '기본 지도 · OpenStreetMap(다크/라이트 테마 연동) · TMAP AppKey를 연결하면 교통·경로가 열려요');
    else setMapStatus('fallback', note || 'TMAP 키를 확인할 수 없어 기본 지도로 표시하고 있어요.');

    if (currentDest) placeMarker(currentDest);
    if (mapState.lastPos) placeMeMarker(mapState.lastPos);
    if (guidance.active && guidance.route && currentDest) drawMainRoute(guidance.route);
    if (state.settings.traffic && state.settings.tmapKey.trim()) scheduleTrafficRefresh(100, true);
  }

  /* ---------- TMAP SDK v2 로더 (document.write 차단 대응 + 단계별 진단) ----------
     TMAP jsv2 로더는 실행 중 document.write("<script src='https://topopentileN.tmap.co.kr/scriptSDKV2/tmapjs2.min.js?...'>")로
     본체 스크립트를 끼워 넣습니다. 그런데 <script>를 동적으로(async) 붙이면 브라우저가 그 document.write를 무시하기 때문에
     window.Tmapv2 껍데기만 생기고 Tmapv2.Map 은 없습니다. → 로더가 실행되는 동안에만 document.write를 가로채,
     쓰려던 본체 스크립트 주소를 뽑아 직접 DOM으로 붙입니다. */
  const TMAP_LOADER_TIMEOUT = 10000;
  const TMAP_SUB_TIMEOUT = 10000;
  const TMAP_READY_WAIT = 4000;

  const tmapDiag = { stage: 'idle', detail: '', subs: 0, captured: false, renderMs: 0, at: 0 };
  function setTmapDiag(stage, detail) {
    tmapDiag.stage = stage;
    tmapDiag.detail = detail == null ? '' : String(detail);
    tmapDiag.at = Date.now();
  }
  function tmapFail(code, stage, detail) {
    const err = new Error(code);
    err.stage = stage || code;
    err.code = code;
    err.detail = detail || '';
    return err;
  }
  function extractScriptSrcs(html) {
    const out = [];
    const re = /<script[^>]*\ssrc\s*=\s*(['\"])(.*?)\1[^>]*>/gi;
    let m;
    while ((m = re.exec(String(html || '')))) { if (m[2]) out.push(m[2]); }
    return out;
  }
  function appendTmapScript(src, timeoutMs) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.setAttribute('data-tmap-sdk', 'sub');
      let done = false;
      const timer = setTimeout(() => {
        if (done) return; done = true;
        try { s.remove(); } catch (e) {}
        reject(tmapFail('sub_timeout', 'sub_timeout', `${Math.round((timeoutMs || TMAP_SUB_TIMEOUT) / 1000)}s 안에 응답 없음 · ${src}`));
      }, timeoutMs || TMAP_SUB_TIMEOUT);
      s.async = false;
      s.onload = () => { if (done) return; done = true; clearTimeout(timer); resolve(src); };
      s.onerror = () => { if (done) return; done = true; clearTimeout(timer); try { s.remove(); } catch (e) {} reject(tmapFail('sub_script_error', 'sub_script_error', src)); };
      s.src = src;
      document.head.appendChild(s);
    });
  }
  async function waitForTmapMap(maxMs) {
    const t0 = performance.now();
    while (performance.now() - t0 < maxMs) {
      if (window.Tmapv2 && typeof window.Tmapv2.Map === 'function') return true;
      await wait(120);
    }
    return !!(window.Tmapv2 && typeof window.Tmapv2.Map === 'function');
  }
  function tmapSdkReady() { return !!(window.Tmapv2 && typeof window.Tmapv2.Map === 'function'); }
  function ensureTmapSdk(key) {
    if (tmapSdkReady()) return Promise.resolve();
    return loadTmapSdk(key);
  }

  let tmapSdkLoading = null; // { key, promise }
  function loadTmapSdk(key) {
    if (tmapSdkReady()) return Promise.resolve();
    if (tmapSdkLoading && tmapSdkLoading.key === key) return tmapSdkLoading.promise;
    // 이전에 붙인 TMAP 스크립트 정리
    $$('script[data-tmap-sdk]').forEach((el) => { try { el.remove(); } catch (e) {} });

    const promise = new Promise((resolve, reject) => {
      const src = 'https://apis.openapi.sk.com/tmap/jsv2?version=1&appKey=' + encodeURIComponent(key);
      const script = document.createElement('script');
      script.setAttribute('data-tmap-sdk', 'loader');
      let settled = false;
      let writeBuf = '';
      let wrote = false;
      const origWrite = document.write;
      const origWriteln = document.writeln;
      const shimWrite = function () { wrote = true; writeBuf += Array.prototype.join.call(arguments, ''); };
      const shimWriteln = function () { wrote = true; writeBuf += Array.prototype.join.call(arguments, '') + '\n'; };
      const restoreWrite = () => {
        try { if (document.write === shimWrite) document.write = origWrite; } catch (e) {}
        try { if (document.writeln === shimWriteln) document.writeln = origWriteln; } catch (e) {}
      };
      const fail = (err) => {
        if (settled) return; settled = true;
        clearTimeout(timer);
        restoreWrite();
        try { script.remove(); } catch (e) {}
        // 로더가 남긴 껍데기(Tmapv2 네임스페이스만 있고 Map이 없는 상태)는 지워 다음 재시도가 깨끗하게 시작되게
        if (!tmapSdkReady()) { try { delete window.Tmapv2; } catch (e) { window.Tmapv2 = undefined; } }
        tmapDiag.captured = !!wrote;
        tmapDiag.subs = extractScriptSrcs(writeBuf).length;
        setTmapDiag(err.stage || 'sdk_missing', err.detail || err.code || '');
        reject(err);
      };
      const timer = setTimeout(() => fail(tmapFail('timeout', 'timeout', `${TMAP_LOADER_TIMEOUT / 1000}초 안에 로더 응답 없음`)), TMAP_LOADER_TIMEOUT);
      // document.write 가로채기 (재정의가 막히는 브라우저면 그대로 두고 아래 DOM 폴링에 맡김)
      try { document.write = shimWrite; document.writeln = shimWriteln; } catch (e) {}
      script.async = true;
      script.onerror = () => fail(tmapFail('script_error', 'script_error', 'jsv2 로더 응답 없음 (네트워크·광고 차단·키 오류 403 등)'));
      script.onload = async () => {
        if (settled) return;
        restoreWrite();
        try {
          const subs = extractScriptSrcs(writeBuf);
          tmapDiag.captured = !!wrote;
          tmapDiag.subs = subs.length;
          setTmapDiag(subs.length ? 'sub_loading' : 'loader_ok', wrote ? `document.write 가로채기 성공 · 하위 스크립트 ${subs.length}개` : 'document.write 호출 없음');
          for (const u of subs) {
            if (settled) return;
            await appendTmapScript(u, TMAP_SUB_TIMEOUT);
          }
          if (settled) return;
          const ok = await waitForTmapMap(subs.length ? TMAP_READY_WAIT : 1200);
          if (settled) return;
          if (!ok) {
            const detail = subs.length
              ? `하위 스크립트 ${subs.length}개 로드 후에도 Tmapv2.Map 없음`
              : (wrote ? 'document.write를 가로챘지만 스크립트 주소가 없음' : 'document.write를 가로채지 못함(브라우저 차단 의심)');
            fail(tmapFail('sdk_missing', 'sdk_missing', detail));
            return;
          }
          settled = true; clearTimeout(timer);
          setTmapDiag('sdk_ready', `Tmapv2.Map 준비됨 · 하위 스크립트 ${subs.length}개`);
          resolve();
        } catch (e) {
          fail(e && e.stage ? e : tmapFail('sub_script_error', 'sub_script_error', (e && e.message) || ''));
        }
      };
      script.src = src;
      document.head.appendChild(script);
    });
    tmapSdkLoading = { key, promise };
    promise.catch(() => { if (tmapSdkLoading && tmapSdkLoading.key === key) tmapSdkLoading = null; });
    return promise;
  }

  async function waitForTmapRender(token, elId, maxMs) {
    const t0 = performance.now();
    while (true) {
      if (token !== mapState.token) return { ok: false, aborted: true, ms: Math.round(performance.now() - t0) };
      const el = document.getElementById(elId);
      if (el && el.firstElementChild) return { ok: true, ms: Math.round(performance.now() - t0) };
      const ms = Math.round(performance.now() - t0);
      if (ms >= maxMs) return { ok: false, aborted: false, ms };
      await wait(120);
    }
  }

  async function tryTmap(key) {
    const token = mapState.token;
    // v2.2: 미니 지도에서 이미 TMAP 연결을 확인했으면(ok) 내비 지도 재연결 중에도 ‘연결됨’ 배지를 유지한다
    if (mapState.tmapStatus !== 'ok') mapState.tmapStatus = 'pending';
    mapState.tmapFailStage = ''; mapState.tmapFailCode = ''; mapState.tmapFailDetail = '';
    setTmapDiag('loader', 'jsv2 로더 요청 중');
    refreshModeUI();
    initLeaflet('base', 'TMAP 연결 확인 중…');
    setMapStatus('base', 'TMAP 연결 확인 중… (잠시만 기다려 주세요)');
    try {
      await loadTmapSdk(key);
      if (token !== mapState.token) return;
      if (!tmapSdkReady()) throw tmapFail('sdk_missing', 'sdk_missing', 'Tmapv2.Map 없음');
      // Leaflet 제거 후 TMAP 지도 생성
      destroyLeaflet();
      destroyTmap();
      freshMapEl();
      const center = currentDest ? { lat: currentDest.lat, lng: currentDest.lng } : (mapState.lastPos || DEFAULT_VIEW);
      let tmap;
      try {
        tmap = new window.Tmapv2.Map('map', {
          center: new window.Tmapv2.LatLng(center.lat, center.lng),
          width: '100%',
          height: '100%',
          zoom: 16,
          zoomControl: true,
          scrollwheel: true
        });
      } catch (e) {
        throw tmapFail('map_create_error', 'map_create_error', (e && e.message ? String(e.message) : '지도 생성 예외').slice(0, 90));
      }
      if (token !== mapState.token) { try { tmap.setMap && tmap.setMap(null); } catch (e) {} return; }
      mapState.tmap = tmap;
      mapState.engine = 'tmap';
      bindTmapUserDrag(tmap);
      setTmapZoom(tmap, FOLLOW_ZOOM);
      // v2: 500ms 고정 대기 → 2.5초까지 120ms 간격 폴링 (느린 모바일·네트워크에서 render_failed 오탐 방지)
      const rendered = await waitForTmapRender(token, 'map', 2500);
      if (rendered.aborted) return;
      if (!rendered.ok) throw tmapFail(`render_failed(${rendered.ms}ms)`, 'render_failed', `2.5초 폴링 후에도 지도 DOM이 그려지지 않음 (${rendered.ms}ms)`);
      mapState.tmapStatus = 'ok';
      mapState.tmapRenderMs = rendered.ms;
      setTmapDiag('ok', `render ${rendered.ms}ms · TMAP 지도 연결 완료`);
      setMapStatus('tmap', 'TMAP 지도 연결됨 · 실시간 교통정보·주변 카테고리 검색·자동차 경로 요약 사용 가능');
      refreshModeUI();
      tidyTmapOverlays('map');
      setTimeout(() => { if (token === mapState.token) tidyTmapOverlays('map'); }, 400);
      setTmapZoom(tmap, FOLLOW_ZOOM);
      if (currentDest) placeMarker(currentDest);
      if (mapState.lastPos) placeMeMarker(mapState.lastPos);
      if (guidance.active && guidance.route && currentDest) drawMainRoute(guidance.route);
      if (state.settings.traffic) scheduleTrafficRefresh(100, true);
      showToast('TMAP 지도가 연결됐어요. 실시간 교통정보와 경로 요약을 쓸 수 있어요.');
      if (currentDest) updateRouteInfo();
    } catch (err) {
      if (token !== mapState.token) return;
      mapState.tmapStatus = 'failed';
      mapState.tmap = null;
      mapState.engine = 'leaflet';
      mapState.tmapFailStage = (err && err.stage) ? err.stage : 'unknown';
      mapState.tmapFailCode = (err && err.code) ? err.code : ((err && err.message) || 'unknown');
      mapState.tmapFailDetail = (err && err.detail) ? err.detail : '';
      if (tmapDiag.stage === 'loader' || tmapDiag.stage === 'sdk_ready' || !tmapDiag.stage) {
        setTmapDiag(mapState.tmapFailStage, mapState.tmapFailDetail || mapState.tmapFailCode);
      }
      const brief = mapState.tmapFailCode;
      if (!mapState.leaflet) initLeaflet('fallback', `TMAP 연결 실패(${brief}) · 기본 지도로 표시하고 있어요. 안내 탭에서 진단 코드를 확인해 주세요.`);
      else setMapStatus('fallback', `TMAP 연결 실패(${brief}) · 기본 지도로 표시하고 있어요. 안내 탭에서 진단 코드를 확인해 주세요.`);
      refreshModeUI();
      if (state.settings.traffic) { state.settings.traffic = false; saveState(); updateTrafficBtn(); }
    }
  }

  function initMap() {
    const token = ++mapState.token;
    const key = state.settings.tmapKey.trim();
    if (key) {
      tryTmap(key);
    } else {
      mapState.tmapStatus = 'none';
      initLeaflet('base');
      refreshModeUI();
    }
    return token;
  }

  function ensureMapReady() {
    if (mapState.initialized) return;
    mapState.initialized = true;
    initMap();
  }

  function reinitMap() {
    if (!mapState.initialized) { refreshModeUI(); return; }
    mapState.token++;
    clearLeafletRoute(); clearTmapRoute();
    clearLeafletTraffic(); clearTmapTraffic();
    const key = state.settings.tmapKey.trim();
    if (!key) {
      mapState.tmapStatus = 'none';
      initLeaflet('base');
      refreshModeUI();
    } else {
      tryTmap(key);
    }
  }

  function scheduleMapResize() {
    clearTimeout(mapState.resizeTimer);
    mapState.resizeTimer = setTimeout(() => {
      if (mapState.leaflet) { try { mapState.leaflet.invalidateSize(); } catch (e) {} }
    }, 120);
  }

  function getMapCenter() {
    if (mapState.engine === 'leaflet' && mapState.leaflet) {
      const c = mapState.leaflet.getCenter();
      return { lat: c.lat, lng: c.lng };
    }
    if (mapState.engine === 'tmap' && mapState.tmap) {
      try {
        const c = mapState.tmap.getCenter();
        const lat = typeof c.lat === 'function' ? c.lat() : (typeof c._lat === 'number' ? c._lat : Number(c.lat));
        const lng = typeof c.lng === 'function' ? c.lng() : (typeof c._lng === 'number' ? c._lng : Number(c.lng));
        if (isFinite(lat) && isFinite(lng)) return { lat, lng };
      } catch (e) {}
    }
    return { lat: currentDest ? currentDest.lat : DEFAULT_VIEW.lat, lng: currentDest ? currentDest.lng : DEFAULT_VIEW.lng };
  }

  function getMapZoom() {
    if (mapState.engine === 'leaflet' && mapState.leaflet) return mapState.leaflet.getZoom();
    if (mapState.engine === 'tmap' && mapState.tmap) {
      try { const z = mapState.tmap.getZoom(); if (isFinite(z)) return Number(z); } catch (e) {}
      return 16;
    }
    return DEFAULT_VIEW.zoom;
  }

  /* ============================== 홈 실시간 미니 지도 ============================== */

  const miniState = {
    initialized: false, stale: false, token: 0, engine: 'none',
    leaflet: null, tileLayer: null, markers: null,
    tmap: null, tmapMarkers: [], tmapRoutePolylines: [], routeLayer: null,
    tmapPin: null, tmapMe: null, tmapMeMap: null,
    resizeTimer: null
  };

  function miniCenter() {
    if (currentDest) return { lat: currentDest.lat, lng: currentDest.lng, zoom: FOLLOW_ZOOM };
    if (mapState.lastPos) return { lat: mapState.lastPos.lat, lng: mapState.lastPos.lng, zoom: FOLLOW_ZOOM };
    return { lat: DEFAULT_VIEW.lat, lng: DEFAULT_VIEW.lng, zoom: DEFAULT_VIEW.zoom };
  }

  function setMiniStatus(text) {
    const el = $('#miniMapStatus');
    if (el) el.textContent = text;
  }

  function freshMiniMapEl() {
    const old = document.getElementById('miniMap');
    if (!old) return null;
    const fresh = document.createElement('div');
    fresh.id = 'miniMap';
    fresh.className = 'mini-map-canvas';
    fresh.setAttribute('role', 'application');
    fresh.setAttribute('aria-label', '실시간 미니 지도');
    old.replaceWith(fresh);
    return fresh;
  }

  function destroyMiniLeaflet() {
    if (miniState.leaflet) safeRemoveLeaflet(miniState.leaflet);
    miniState.leaflet = null; miniState.tileLayer = null; miniState.markers = null; miniState.routeLayer = null;
  }
  function destroyMiniTmap() {
    try { (miniState.tmapMarkers || []).forEach((m) => { try { m.setMap(null); } catch (e) {} }); } catch (e) {}
    miniState.tmapMarkers = [];
    try { (miniState.tmapRoutePolylines || []).forEach((p) => { try { p.setMap(null); } catch (e) {} }); } catch (e) {}
    miniState.tmapRoutePolylines = [];
    try { if (miniState.tmap && miniState.tmap.setMap) miniState.tmap.setMap(null); } catch (e) {}
    miniState.tmap = null; miniState.tmapPin = null; miniState.tmapMe = null; miniState.tmapMeMap = null;
  }

  // v2.2: TMAP 미니 지도의 ‘내 위치’ 파란 점 — 매 GPS 업데이트마다 좌표를 갱신한다
  function placeMiniTmapMe(pos) {
    if (!pos || !miniState.tmap || !window.Tmapv2 || !window.Tmapv2.Marker) return;
    const T = window.Tmapv2;
    try {
      const ll = new T.LatLng(pos.lat, pos.lng);
      if (miniState.tmapMe && typeof miniState.tmapMe.setPosition === 'function') {
        miniState.tmapMe.setPosition(ll);
        if (miniState.tmapMeMap !== miniState.tmap && typeof miniState.tmapMe.setMap === 'function') {
          miniState.tmapMe.setMap(miniState.tmap);
          miniState.tmapMeMap = miniState.tmap;
        }
        return;
      }
      if (miniState.tmapMe) { try { miniState.tmapMe.setMap(null); } catch (e) {} }
      const opts = {
        position: ll, icon: meSvgDataUrl(), iconSize: new T.Size(28, 28), title: '내 위치', zIndex: 200, map: miniState.tmap
      };
      const off = meMarkerOffset(28); if (off) opts.offset = off;
      miniState.tmapMe = new T.Marker(opts);
      miniState.tmapMeMap = miniState.tmap;
    } catch (e) {}
  }

  function drawMiniMarkers() {
    const anchor = currentDest || { name: DEALER.name, address: DEALER.address, lat: DEALER.lat, lng: DEALER.lng };
    if (miniState.engine === 'leaflet' && miniState.leaflet && miniState.markers) {
      miniState.markers.clearLayers();
      try {
        const icon = L.divIcon({ className: 'pin-wrap', html: '<div class="pin-marker mini"></div>', iconSize: [28, 28], iconAnchor: [14, 27] });
        L.marker([anchor.lat, anchor.lng], { icon, title: anchor.name || '' }).addTo(miniState.markers);
        if (mapState.lastPos) {
          const meIcon = L.divIcon({ className: 'pin-wrap', html: '<div class="me-marker mini"></div>', iconSize: [14, 14], iconAnchor: [7, 7] });
          L.marker([mapState.lastPos.lat, mapState.lastPos.lng], { icon: meIcon, title: '내 위치' }).addTo(miniState.markers);
        }
      } catch (e) {}
    } else if (miniState.engine === 'tmap' && miniState.tmap && window.Tmapv2 && window.Tmapv2.Marker) {
      try {
        const T = window.Tmapv2;
        if (miniState.tmapPin && typeof miniState.tmapPin.setPosition === 'function') {
          miniState.tmapPin.setPosition(new T.LatLng(anchor.lat, anchor.lng));
        } else {
          if (miniState.tmapPin) { try { miniState.tmapPin.setMap(null); } catch (e) {} }
          const opts = {
            position: new T.LatLng(anchor.lat, anchor.lng),
            icon: pinSvgDataUrl(), iconSize: new T.Size(28, 34), title: anchor.name || '', map: miniState.tmap
          };
          miniState.tmapPin = new T.Marker(opts);
        }
        miniState.tmapMarkers = [miniState.tmapPin];
        if (mapState.lastPos) placeMiniTmapMe(mapState.lastPos);
      } catch (e) {}
    }
  }

  function initMiniLeaflet(note) {
    destroyMiniTmap(); destroyMiniLeaflet();
    freshMiniMapEl();
    miniState.engine = 'leaflet';
    if (typeof L === 'undefined') { setMiniStatus('지도 라이브러리를 불러오지 못했어요.'); return; }
    const c = miniCenter();
    let map;
    try {
      map = L.map('miniMap', {
        center: [c.lat, c.lng], zoom: c.zoom,
        zoomControl: false, attributionControl: true,
        scrollWheelZoom: false, dragging: true, tap: true
      });
    } catch (e) { setMiniStatus('미니 지도를 만들지 못했어요.'); return; }
    miniState.leaflet = map;
    miniState.markers = L.layerGroup().addTo(map);
    miniState.tileLayer = L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTR }).addTo(map);
    map.on('dragstart', onMapUserDrag);
    drawMiniMarkers();
    if (guidance.active && guidance.route && currentDest) drawMiniRoute(guidance.route);
    setTimeout(() => { try { map.invalidateSize(); } catch (e) {} }, 80);
    setMiniStatus(note || '실시간 기본 지도(OSM 다크) · 끌어서 이동');
  }

  // v2.2: 홈 미니 지도에서 TMAP 타일/SDK가 실제로 로드되면 상단 배지를 ‘TMAP 연결됨’으로 정확히 갱신
  function markTmapConnected() {
    if (!tmapKey()) return;
    if (mapState.tmapStatus === 'ok') return;
    mapState.tmapStatus = 'ok';
    if (!tmapDiag.stage || tmapDiag.stage === 'idle') setTmapDiag('ok', 'TMAP 미니 지도 연결 완료');
    refreshModeUI();
  }

  async function initMiniTmap(key, token) {
    await ensureTmapSdk(key);
    if (token !== miniState.token) return;
    if (!tmapSdkReady()) throw tmapFail('sdk_missing', 'sdk_missing', 'Tmapv2.Map 없음');
    destroyMiniLeaflet(); destroyMiniTmap(); freshMiniMapEl();
    const c = miniCenter();
    let tmap;
    try {
      tmap = new window.Tmapv2.Map('miniMap', {
        center: new window.Tmapv2.LatLng(c.lat, c.lng),
        width: '100%', height: '100%', zoom: c.zoom, zoomControl: false, scrollwheel: false
      });
    } catch (e) { throw tmapFail('map_create_error', 'map_create_error', (e && e.message ? String(e.message) : '').slice(0, 80)); }
    if (token !== miniState.token) { try { tmap.setMap && tmap.setMap(null); } catch (e) {} return; }
    miniState.tmap = tmap; miniState.engine = 'tmap';
    bindTmapUserDrag(tmap);
    setTmapZoom(tmap, c.zoom);
    // v2: 고정 150ms 대기 대신 2.5초까지 폴링 (느린 모바일·네트워크 오탐 방지)
    const rendered = await waitForMiniRender(token, 2500);
    if (rendered.aborted) return;
    if (!rendered.ok) throw tmapFail(`render_failed(${rendered.ms}ms)`, 'render_failed', `2.5초 폴링 후에도 미니 지도 DOM 없음 (${rendered.ms}ms)`);
    // v2.2: 렌더 직후 주행 줌(16)과 내 위치 중심을 한 번 더 고정
    setTmapZoom(tmap, c.zoom);
    if (geo.follow && mapState.lastPos && !currentDest && !guidance.active) tmapCenterOn(tmap, mapState.lastPos, FOLLOW_ZOOM);
    drawMiniMarkers();
    tidyTmapOverlays('miniMap');
    setTimeout(() => { if (token === miniState.token) tidyTmapOverlays('miniMap'); }, 420);
    if (guidance.active && guidance.route && currentDest) drawMiniRoute(guidance.route);
    setMiniStatus('TMAP 실시간 미니 지도 · 끌어서 이동');
    markTmapConnected();
  }

  async function waitForMiniRender(token, maxMs) {
    const t0 = performance.now();
    while (true) {
      if (token !== miniState.token) return { ok: false, aborted: true, ms: Math.round(performance.now() - t0) };
      const el = document.getElementById('miniMap');
      if (el && el.firstElementChild) return { ok: true, ms: Math.round(performance.now() - t0) };
      const ms = Math.round(performance.now() - t0);
      if (ms >= maxMs) return { ok: false, aborted: false, ms };
      await wait(120);
    }
  }

  function initMiniMap() {
    if (!document.getElementById('miniMap')) return;
    miniState.initialized = true;
    miniState.stale = false;
    const token = ++miniState.token;
    const key = state.settings.tmapKey.trim();
    if (!key) { initMiniLeaflet(); return; }
    // 키가 있으면 기본 지도(OSM 다크)를 먼저 보여주고, TMAP SDK가 준비되면 TMAP 지도로 바꿔 그린다.
    initMiniLeaflet('TMAP 미니 지도 준비 중… (잠시 기본 지도 표시)');
    initMiniTmap(key, token).catch((err) => {
      if (token !== miniState.token) return;
      // v2.2: 미니 지도에서 TMAP 연결이 실패하면 배지도 ‘대기’에 머물지 않고 실제 실패 상태로 갱신
      if (mapState.tmapStatus === 'pending' || mapState.tmapStatus === 'ok') {
        mapState.tmapStatus = 'failed';
        mapState.tmapFailStage = (err && err.stage) ? err.stage : 'sdk_missing';
        mapState.tmapFailCode = (err && err.code) ? err.code : ((err && err.message) || 'unknown');
        mapState.tmapFailDetail = (err && err.detail) ? err.detail : '';
        if (tmapDiag.stage === 'idle' || tmapDiag.stage === 'loader' || tmapDiag.stage === 'sdk_ready' || !tmapDiag.stage) {
          setTmapDiag(mapState.tmapFailStage, mapState.tmapFailDetail || mapState.tmapFailCode);
        }
        refreshModeUI();
      }
      if (miniState.engine !== 'leaflet') initMiniLeaflet('TMAP 미니 지도 실패 · 기본 지도(OSM 다크)로 표시');
      else setMiniStatus('TMAP 미니 지도 실패 · 기본 지도(OSM 다크)로 표시');
    });
  }

  function scheduleMiniResize() {
    clearTimeout(miniState.resizeTimer);
    miniState.resizeTimer = setTimeout(() => {
      if (miniState.leaflet) { try { miniState.leaflet.invalidateSize(); } catch (e) {} }
    }, 140);
  }

  function refreshMiniMap() {
    if (!miniState.initialized) return;
    if (currentTab === 'home') initMiniMap();
    else miniState.stale = true;
  }

  // 목적지 선택/해제·내 위치 수신 때 미니 지도 마커·중심 동기화
  function updateMiniView(place) {
    if (!miniState.initialized) return;
    try { drawMiniMarkers(); } catch (e) {}
    if (!place) return;
    const lat = Number(place.lat), lng = Number(place.lng);
    if (!isFinite(lat) || !isFinite(lng)) return;
    // v2.2: Leaflet·TMAP 모두 목적지 중심 + 줌 16으로 맞춘다
    recenterMiniTo({ lat, lng }, { animate: true, zoom: FOLLOW_ZOOM });
  }

  function expandFromMini() {
    let center = null;
    if (miniState.engine === 'leaflet' && miniState.leaflet) {
      try { const c = miniState.leaflet.getCenter(); center = { lat: c.lat, lng: c.lng, zoom: miniState.leaflet.getZoom() }; } catch (e) {}
    }
    setTab('nav');
    ensureMapReady();
    scheduleMapResize();
    if (center && !currentDest) {
      setTimeout(() => {
        if (mapState.engine === 'leaflet' && mapState.leaflet) {
          try { mapState.leaflet.setView([center.lat, center.lng], clamp(center.zoom + 1, 14, 18), { animate: false }); } catch (e) {}
        } else if (mapState.engine === 'tmap' && mapState.tmap && window.Tmapv2) {
          try { mapState.tmap.setCenter(new window.Tmapv2.LatLng(center.lat, center.lng)); } catch (e) {}
        }
      }, 420);
    }
  }

  /* ---------- 마커 ---------- */

  function pinSvgDataUrl() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="44" viewBox="0 0 36 44"><path d="M18 2C9.7 2 3 8.7 3 17c0 10.6 13.2 23.4 13.8 24a1.7 1.7 0 0 0 2.4 0C19.8 40.4 33 30.6 33 17 33 8.7 26.3 2 18 2z" fill="#2f7dff" stroke="#ffffff" stroke-width="3"/><circle cx="18" cy="17" r="5.5" fill="#ffffff"/></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  function meSvgDataUrl() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><circle cx="14" cy="14" r="13" fill="rgba(34,211,238,0.25)"/><circle cx="14" cy="14" r="8" fill="#22d3ee" stroke="#ffffff" stroke-width="3"/></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function clearLeafletMarkers() { if (mapState.leafletMarkers) mapState.leafletMarkers.clearLayers(); }

  function placeMarker(place) {
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return;
    if (mapState.engine === 'leaflet' && mapState.leaflet) {
      if (!mapState.leafletMarkers) mapState.leafletMarkers = L.layerGroup().addTo(mapState.leaflet);
      mapState.leafletMarkers.clearLayers();
      const icon = L.divIcon({ className: 'pin-wrap', html: '<div class="pin-marker"></div>', iconSize: [34, 34], iconAnchor: [17, 32] });
      L.marker([place.lat, place.lng], { icon, title: place.name || '' }).addTo(mapState.leafletMarkers);
      try { mapState.leaflet.setView([place.lat, place.lng], Math.max(mapState.leaflet.getZoom(), 15), { animate: true }); } catch (e) {}
      if (mapState.lastPos) placeMeMarker(mapState.lastPos);
    } else if (mapState.engine === 'tmap' && mapState.tmap && window.Tmapv2 && window.Tmapv2.Marker) {
      clearTmapMarkers();
      try {
        const m = new window.Tmapv2.Marker({
          position: new window.Tmapv2.LatLng(place.lat, place.lng),
          icon: pinSvgDataUrl(),
          iconSize: new window.Tmapv2.Size(36, 44),
          title: place.name || '',
          map: mapState.tmap
        });
        mapState.tmapMarkers.push(m);
        mapState.tmap.setCenter(new window.Tmapv2.LatLng(place.lat, place.lng));
      } catch (e) {}
    }
  }

  function placeMeMarker(pos) {
    if (!pos) return;
    if (mapState.engine === 'leaflet' && mapState.leaflet) {
      if (!mapState.leafletMarkers) mapState.leafletMarkers = L.layerGroup().addTo(mapState.leaflet);
      if (mapState._meMarker) mapState.leafletMarkers.removeLayer(mapState._meMarker);
      const icon = L.divIcon({ className: 'pin-wrap', html: '<div class="me-marker"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
      mapState._meMarker = L.marker([pos.lat, pos.lng], { icon, title: '내 위치', zIndexOffset: 500 }).addTo(mapState.leafletMarkers);
    } else if (mapState.engine === 'tmap' && mapState.tmap && window.Tmapv2 && window.Tmapv2.Marker) {
      try {
        const T = window.Tmapv2;
        // v2.2: 매 위치 업데이트마다 마커를 새로 만들지 않고 좌표만 갱신
        if (mapState._tmapMe && typeof mapState._tmapMe.setPosition === 'function') {
          mapState._tmapMe.setPosition(new T.LatLng(pos.lat, pos.lng));
        } else {
          if (mapState._tmapMe) { try { mapState._tmapMe.setMap(null); } catch (e) {} }
          const opts = {
            position: new T.LatLng(pos.lat, pos.lng),
            icon: meSvgDataUrl(),
            iconSize: new T.Size(28, 28),
            title: '내 위치',
            zIndex: 200,
            map: mapState.tmap
          };
          const off = meMarkerOffset(28); if (off) opts.offset = off;
          mapState._tmapMe = new T.Marker(opts);
        }
      } catch (e) {}
    }
  }

  function clearMarkerAndRoute() {
    clearLeafletMarkers(); clearTmapMarkers();
    mapState._meMarker = null; mapState._tmapMe = null;
    if (mapState.lastPos) placeMeMarker(mapState.lastPos);
    clearLeafletRoute(); clearTmapRoute();
  }
  function clearLeafletRoute() { if (mapState.routeLayer) { try { mapState.leaflet && mapState.leaflet.removeLayer(mapState.routeLayer); } catch (e) {} mapState.routeLayer = null; } }
  function clearLeafletTraffic() { if (mapState.trafficGroup) { try { mapState.leaflet && mapState.leaflet.removeLayer(mapState.trafficGroup); } catch (e) {} mapState.trafficGroup = null; } }

  /* ---------- TMAP 좌표 보정 ---------- */

  function tmapCoordToLatLng(latRaw, lngRaw) {
    let lat = Number(latRaw), lng = Number(lngRaw);
    if (!isFinite(lat) || !isFinite(lng)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      if (window.Tmapv2 && window.Tmapv2.Projection && window.Tmapv2.Projection.convertEPSG3857ToWGS84GEO && window.Tmapv2.Point) {
        try {
          const p = window.Tmapv2.Projection.convertEPSG3857ToWGS84GEO(new window.Tmapv2.Point(lng, lat));
          const pLat = typeof p.lat === 'function' ? p.lat() : Number(p._lat !== undefined ? p._lat : p.lat);
          const pLng = typeof p.lng === 'function' ? p.lng() : Number(p._lng !== undefined ? p._lng : p.lng);
          if (isFinite(pLat) && isFinite(pLng)) return { lat: pLat, lng: pLng };
        } catch (e) {}
      }
      const R = 6378137;
      const wLat = (2 * Math.atan(Math.exp(lat / R)) - Math.PI / 2) * 180 / Math.PI;
      const wLng = (lng / R) * 180 / Math.PI;
      return { lat: wLat, lng: wLng };
    }
    return { lat, lng };
  }

  function tmapAddressOf(poi) {
    const lot = [poi.upperAddrName, poi.middleAddrName, poi.lowerAddrName].filter(Boolean).join(' ').trim();
    let road = '';
    if (poi.roadName) {
      road = `${poi.roadName} ${poi.firstNo || ''}${poi.secondNo ? '-' + poi.secondNo : ''}`.trim();
    }
    const parts = [lot, road].filter(Boolean);
    return parts.join(' · ') || poi.detailAddrName || poi.lowerAddrName || '';
  }

  function parseTmapPois(data) {
    const raw = data && data.searchPoiInfo && data.searchPoiInfo.pois ? data.searchPoiInfo.pois.poi : null;
    let arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (raw && typeof raw === 'object') arr = [raw];
    return arr.map((p) => {
      const c = tmapCoordToLatLng(p.noorLat != null ? p.noorLat : p.frontLat, p.noorLon != null ? p.noorLon : p.frontLon);
      if (!c) return null;
      const name = p.name || '이름 없는 장소';
      const address = tmapAddressOf(p);
      const out = { name, address, lat: c.lat, lng: c.lng, source: 'tmap' };
      if (p.distance != null && isFinite(Number(p.distance))) out.distance = Number(p.distance);
      return out;
    }).filter(Boolean);
  }

  /* ============================== 검색 · 주변 ============================== */

  let searchResultsCache = [];
  let searchSeq = 0;
  let nearbySeq = 0;

  function tmapKey() { return state.settings.tmapKey.trim(); }

  async function tmapFetchJson(path, params, opts) {
    const o = opts || {};
    const key = tmapKey();
    const qs = new URLSearchParams(params).toString();
    const url = `https://apis.openapi.sk.com${path}?${qs}`;
    const headers = Object.assign({ appKey: key, Accept: 'application/json' }, o.headers || {});
    const init = { method: o.method || 'GET', headers };
    if (o.body) { init.body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    let res;
    try {
      res = await fetch(url, init);
    } catch (e) {
      // 헤더가 CORS로 막힌 경우를 대비해 appKey를 쿼리로 붙여 한 번만 재시도
      const sep = url.includes('?') ? '&' : '?';
      res = await fetch(`${url}${sep}appKey=${encodeURIComponent(key)}`, { method: init.method, headers: o.body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' }, body: init.body });
    }
    if (!res.ok) {
      const err = new Error('tmap_http_' + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async function searchTmapPoi(keyword, opts) {
    const o = opts || {};
    const params = {
      version: 1, format: 'json', searchKeyword: keyword, searchType: 'all',
      count: o.count || 10, resCoordType: 'WGS84GEO', reqCoordType: 'WGS84GEO'
    };
    if (o.center) { params.centerLat = o.center.lat; params.centerLon = o.center.lng; }
    const data = await tmapFetchJson('/tmap/pois', params);
    return parseTmapPois(data);
  }

  async function searchTmapAround(center, categories) {
    const params = {
      version: 1, format: 'json', centerLat: center.lat, centerLon: center.lng,
      categories, radius: 3, page: 1, count: 15, resCoordType: 'WGS84GEO', reqCoordType: 'WGS84GEO'
    };
    const data = await tmapFetchJson('/tmap/pois/search/around', params);
    const list = parseTmapPois(data).map((p) => {
      if (p.distance == null) { const km = haversineKm(center, p); p.distance = Math.round(km * 1000); p.distanceKm = km; }
      return p;
    });
    return list;
  }

  async function searchNominatim(keyword) {
    const base = 'https://nominatim.openstreetmap.org/search';
    const tryFetch = async (params) => {
      const res = await fetch(`${base}?${new URLSearchParams(params).toString()}`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('nominatim_http_' + res.status);
      return res.json();
    };
    const params = {
      format: 'jsonv2', q: keyword, limit: 6, 'accept-language': 'ko', addressdetails: 0,
      viewbox: '126.70,35.26,126.99,35.03', bounded: 0
    };
    let arr = await tryFetch(params);
    if (!Array.isArray(arr) || !arr.length) {
      arr = await tryFetch({ format: 'jsonv2', q: keyword, limit: 6, 'accept-language': 'ko' });
    }
    if (!Array.isArray(arr)) return [];
    return arr.map((it) => {
      const display = String(it.display_name || '').replace(/, 대한민국$/, '');
      const name = it.name || display.split(',')[0] || keyword;
      return { name, address: display, lat: Number(it.lat), lng: Number(it.lon), source: 'osm' };
    }).filter((x) => isFinite(x.lat) && isFinite(x.lng));
  }

  async function geocodeAddress(address) {
    const q = String(address || '').trim();
    if (!q) return null;
    // v2: TMAP REST(주소·POI 검색)와 OSM 검색은 JS 지도 SDK와 독립 — SDK가 실패해도 키가 유효하면 TMAP REST를 먼저 쓴다.
    if (tmapKey()) {
      try {
        const list = await searchTmapPoi(q, { count: 5 });
        if (list && list.length) return list[0];
      } catch (e) { /* TMAP REST 실패 → 아래 OSM 폴백 */ }
    }
    try {
      const alt = await searchNominatim(q);
      if (alt && alt.length) return alt[0];
    } catch (e) {}
    return null;
  }

  function showSearchPanel(html) {
    const el = $('#searchResults');
    if (!el) return;
    el.innerHTML = html;
    el.hidden = false;
  }
  function hideSearchPanel() {
    const el = $('#searchResults');
    if (el) { el.hidden = true; el.innerHTML = ''; }
    searchResultsCache = [];
    $$('[data-nearby]').forEach((c) => c.classList.remove('is-active', 'is-busy'));
  }

  function renderResults(list, title, note) {
    searchResultsCache = list;
    const head = `<div class="result-head"><span>${esc(title)}</span><span>${list.length}곳</span></div>`;
    if (!list.length) {
      showSearchPanel(head + `<div class="result-note">검색 결과가 없어요. 다른 검색어로 찾아보세요.${note ? '<br>' + esc(note) : ''}</div>`);
      return;
    }
    const items = list.map((p, i) => {
      const sub = [p.distance != null ? fmtDist((p.distanceKm != null ? p.distanceKm : p.distance / 1000)) : '', p.address].filter(Boolean).join(' · ');
      return `<button type="button" class="result-item" data-result-idx="${i}">
        <span class="result-pin"><svg class="ic" aria-hidden="true"><use href="#i-pin"/></svg></span>
        <span class="result-info"><strong>${esc(p.name)}</strong><span>${esc(sub || '주소 정보 없음')}</span></span>
        <span class="result-go" aria-hidden="true"><svg class="ic"><use href="#i-chevron"/></svg></span>
      </button>`;
    }).join('');
    showSearchPanel(head + items + (note ? `<div class="result-note">${esc(note)}</div>` : ''));
  }

  function renderSearchError(message) {
    searchResultsCache = [];
    showSearchPanel(`<div class="result-note is-error">${esc(message)}</div>`);
  }

  async function doSearch(query, opts) {
    const o = opts || {};
    const q = String(query || '').trim();
    if (!q) { showToast('목적지를 입력해 주세요.', { warn: true }); $('#destInput').focus(); return []; }
    const seq = ++searchSeq;
    searchResultsCache = [];
    showSearchPanel('<div class="result-note">장소를 찾고 있어요…</div>');
    let list = [];
    let note = '';
    let failedTmap = false;
    if (tmapKey()) {
      try {
        list = await searchTmapPoi(q, { count: 10 });
        if (seq !== searchSeq) return [];
      } catch (e) {
        failedTmap = true;
      }
    }
    if (!tmapKey() || failedTmap) {
      try {
        const osm = await searchNominatim(q);
        if (seq !== searchSeq) return [];
        if (failedTmap && osm.length) note = 'TMAP 검색에 실패해 기본 지도 검색 결과를 보여주고 있어요.';
        if (!tmapKey() && osm.length) note = 'TMAP AppKey를 연결하면 주변·상호 검색이 더 정확해져요.';
        list = osm;
      } catch (e) {
        if (seq !== searchSeq) return [];
        if (failedTmap) { renderSearchError('검색 서버에 연결하지 못했어요. 인터넷 연결과 TMAP AppKey를 확인해 주세요.'); if (o.voice) speak('검색 서버에 연결하지 못했어요.'); return []; }
        renderSearchError('검색 서버에 연결하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
        if (o.voice) speak('검색 서버에 연결하지 못했어요.');
        return [];
      }
    }
    renderResults(list, `‘${q}’ 검색 결과`, note);
    if (o.voice) {
      if (list.length) speak(`${q} 검색 결과 ${list.length}곳을 찾았어요.`);
      else speak(`${q} 검색 결과가 없어요. 다른 말로 해보세요.`);
    }
    return list;
  }

  async function overpassNearby(center, osmFilter) {
    const endpoints = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
    const query = `[out:json][timeout:12];nwr${osmFilter}(around:3500,${center.lat},${center.lng});out center 30;`;
    let lastErr = null;
    for (const ep of endpoints) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      try {
        const res = await fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'data=' + encodeURIComponent(query),
          signal: ctrl.signal
        });
        clearTimeout(timer);
        if (!res.ok) { lastErr = new Error('overpass_' + res.status); continue; }
        const json = await res.json();
        const els = Array.isArray(json.elements) ? json.elements : [];
        const seen = new Set();
        const out = [];
        els.forEach((el) => {
          const lat = el.lat != null ? el.lat : (el.center ? el.center.lat : null);
          const lng = el.lon != null ? el.lon : (el.center ? el.center.lon : null);
          if (lat == null || lng == null) return;
          const tags = el.tags || {};
          const name = tags.name || tags.brand || tags.operator || '';
          const key = (name + '|' + lat.toFixed(4) + '|' + lng.toFixed(4)).toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);
          const addr = [tags['addr:city'], tags['addr:district'], tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' ');
          const km = haversineKm(center, { lat, lng });
          out.push({ name: name || '이름 없는 장소', address: addr, lat, lng, distanceKm: km, distance: Math.round(km * 1000), source: 'osm' });
        });
        out.sort((a, b) => a.distanceKm - b.distanceKm);
        return out.slice(0, 12);
      } catch (e) {
        clearTimeout(timer);
        lastErr = e;
      }
    }
    throw lastErr || new Error('overpass_failed');
  }

  async function doNearby(kind, opts) {
    const o = opts || {};
    const cfg = NEARBY[kind];
    if (!cfg) return;
    if (!mapState.initialized) ensureMapReady();
    const triggers = $$(`[data-nearby="${kind}"]`);
    const seq = ++nearbySeq;
    $$('[data-nearby]').forEach((c) => { c.classList.remove('is-active'); c.classList.remove('is-busy'); });
    triggers.forEach((c) => { c.classList.add('is-active'); c.classList.add('is-busy'); });
    const center = getMapCenter();
    showSearchPanel(`<div class="result-note">내 주변 ${esc(cfg.label)}을(를) 찾고 있어요…</div>`);
    let list = [];
    let failed = false;
    let note = '';
    try {
      if (tmapKey()) {
        list = await searchTmapAround(center, cfg.tmap);
      } else {
        list = await overpassNearby(center, cfg.osm);
      }
    } catch (e) {
      // v2: TMAP REST 주변 검색이 실패해도 기본 지도(Overpass)로 폴백해서 계속 찾아준다
      if (tmapKey()) {
        try {
          list = await overpassNearby(center, cfg.osm);
          note = 'TMAP 주변 검색에 실패해 기본 지도(OpenStreetMap) 결과를 보여주고 있어요.';
          failed = false;
        } catch (e2) { failed = true; }
      } else {
        failed = true;
      }
    }
    if (seq !== nearbySeq) return;
    triggers.forEach((c) => c.classList.remove('is-busy'));
    if (failed) {
      const msg = tmapKey()
        ? `주변 ${cfg.label} 검색에 실패했어요. TMAP AppKey 권한과 인터넷 연결을 확인해 주세요.`
        : `주변 ${cfg.label} 검색 서버가 응답하지 않아요. 잠시 후 다시 시도하거나, 안내 탭에서 TMAP AppKey를 연결해 보세요.`;
      renderSearchError(msg);
      showToast(msg, { warn: true, ms: 3200 });
      if (o.voice) speak(`주변 ${cfg.label} 검색에 실패했어요.`);
      return;
    }
    if (kind === 'service') {
      list = list.slice().sort((a, b) => {
        const ah = /현대|hyundai/i.test(a.name) ? 0 : 1;
        const bh = /현대|hyundai/i.test(b.name) ? 0 : 1;
        return ah - bh || (a.distanceKm || 0) - (b.distanceKm || 0);
      });
    }
    const title = `주변 ${cfg.label} (지도 중심 기준)`;
    if (!note) note = tmapKey() ? '' : (list.length ? '기본 지도 모드 결과예요. TMAP AppKey를 연결하면 더 정확해요.' : '반경 3.5km 안에 결과가 없어요. 지도를 다른 곳으로 옮긴 뒤 다시 눌러 보세요.');
    renderResults(list, title, note);
    if (o.voice) {
      if (list.length) speak(`주변 ${cfg.label} ${list.length}곳을 찾았어요.`);
      else speak(`반경 3.5킬로미터 안에서 ${cfg.label}을 찾지 못했어요.`);
    }
  }

  /* ============================== 목적지 · 경로 ============================== */

  let currentDest = null;
  let routeSeq = 0;

  function renderDest() {
    const empty = $('#destEmpty');
    const sel = $('#destSelected');
    if (!empty || !sel) return;
    if (!currentDest) {
      empty.hidden = false; sel.hidden = true;
      const rb = $('#routeBox'); if (rb) rb.hidden = true;
      return;
    }
    empty.hidden = true; sel.hidden = false;
    $('#destName').textContent = currentDest.name || '목적지';
    $('#destAddr').textContent = currentDest.address || `${currentDest.lat.toFixed(4)}, ${currentDest.lng.toFixed(4)}`;
  }

  function selectDestination(place, opts) {
    if (!place) return;
    const lat = Number(place.lat), lng = Number(place.lng);
    if (!isFinite(lat) || !isFinite(lng)) return;
    currentDest = { name: String(place.name || '목적지'), address: String(place.address || ''), lat, lng };
    renderDest();
    placeMarker(currentDest);
    updateRouteInfo();
    if (!(opts && opts.skipRecent)) addRecent(currentDest);
    updateMiniView(currentDest);
    // v2: 목적지 선택 시 짧은 한국어 음성 안내 (라라)
    if (!(opts && opts.skipSpeak)) speak(`${withRo(currentDest.name)} 길안내를 준비합니다.`);
  }

  function clearDestination() {
    currentDest = null;
    routeSeq++;
    if (guidance.active) {
      guidance.active = false; guidance.route = null; guidance.dest = null; guidance.seq++;
      clearMiniRoute();
      renderGuidanceUI();
    }
    renderDest();
    clearMarkerAndRoute();
    updateMiniView(null);
    resumeGeoFollow();
  }

  function routeInfoHtml(main, sub, warn) {
    const box = $('#routeBox');
    if (!box) return;
    box.hidden = false;
    box.classList.toggle('is-warn', !!warn);
    const mainEl = $('#routeMain'); if (mainEl) mainEl.textContent = main;
    const subEl = $('#routeSub'); if (subEl) subEl.textContent = sub;
  }

  function fmtDuration(sec) {
    const min = Math.max(1, Math.round(sec / 60));
    if (min < 60) return `${min}분`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h}시간 ${m}분` : `${h}시간`;
  }

  function distText(meters) { return fmtDist(Number(meters) / 1000).replace('약 ', ''); }

  // v2.1: 경로 계산 — TMAP REST(키 있을 때) → OSRM 공개 자동차 경로 → 직선 안내선(추정)
  function thinPoints(points, max) {
    if (!Array.isArray(points) || points.length <= max) return points || [];
    const step = Math.max(1, Math.floor(points.length / max));
    return points.filter((_, i) => i % step === 0 || i === points.length - 1);
  }

  async function fetchTmapRoute(start, dest, startName) {
    const body = {
      startX: start.lng, startY: start.lat,
      endX: dest.lng, endY: dest.lat,
      startName: startName || '출발', endName: dest.name || '목적지',
      reqCoordType: 'WGS84GEO', resCoordType: 'WGS84GEO',
      searchOption: 0, trafficInfo: 'Y', totalValue: 1, carType: 1
    };
    const data = await tmapFetchJson('/tmap/routes', { version: 1 }, { method: 'POST', body });
    const features = Array.isArray(data.features) ? data.features : [];
    const first = features[0] && features[0].properties ? features[0].properties : {};
    const totalDistance = Number(first.totalDistance);
    const totalTime = Number(first.totalTime);
    if (!isFinite(totalDistance) || totalDistance <= 0) return null;
    const pts = [];
    features.forEach((f) => {
      if (f && f.geometry && f.geometry.type === 'LineString' && Array.isArray(f.geometry.coordinates)) {
        f.geometry.coordinates.forEach((c) => {
          if (Array.isArray(c) && c.length >= 2 && isFinite(c[1]) && isFinite(c[0])) pts.push([Number(c[1]), Number(c[0])]);
        });
      }
    });
    if (pts.length < 2) pts.push([start.lat, start.lng], [dest.lat, dest.lng]);
    return {
      points: pts, distance: totalDistance,
      duration: isFinite(totalTime) && totalTime > 0 ? totalTime : null,
      fare: Number(first.totalFare) || 0, source: 'tmap'
    };
  }

  async function fetchOsrmRoute(start, dest) {
    const url = `${OSRM_ROUTE_URL}${start.lng},${start.lat};${dest.lng},${dest.lat}?overview=full&geometries=geojson&steps=false&alternatives=false`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6500);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('osrm_' + res.status);
      const data = await res.json();
      const r = data && Array.isArray(data.routes) ? data.routes[0] : null;
      if (!r || !r.geometry || !Array.isArray(r.geometry.coordinates) || r.geometry.coordinates.length < 2) return null;
      const pts = r.geometry.coordinates.map((c) => [Number(c[1]), Number(c[0])]).filter((p) => isFinite(p[0]) && isFinite(p[1]));
      if (pts.length < 2) return null;
      const distance = Number(r.distance), duration = Number(r.duration);
      if (!isFinite(distance) || distance <= 0) return null;
      return { points: pts, distance, duration: isFinite(duration) && duration > 0 ? duration : null, source: 'osrm' };
    } finally { clearTimeout(timer); }
  }

  function straightRoute(start, dest) {
    const distance = Math.max(1, haversineKm(start, dest) * 1000);
    // 도심 평균 30km/h 가정(신호·정체 미반영) — 도로 경로를 받지 못했을 때의 추정치
    const duration = Math.max(60, Math.round(distance / (30 / 3.6)));
    return { points: [[start.lat, start.lng], [dest.lat, dest.lng]], distance, duration, source: 'straight' };
  }

  async function computeRoute(start, dest, startName) {
    const key = `${start.lat.toFixed(3)},${start.lng.toFixed(3)}|${dest.lat.toFixed(4)},${dest.lng.toFixed(4)}|${tmapKey() ? 'k' : 'n'}`;
    if (routeCache.route && routeCache.key === key && Date.now() - routeCache.at < 45000) return routeCache.route;
    let route = null;
    if (tmapKey()) { try { route = await fetchTmapRoute(start, dest, startName); } catch (e) { route = null; } }
    if (!route) { try { route = await fetchOsrmRoute(start, dest); } catch (e) { route = null; } }
    if (!route) route = straightRoute(start, dest);
    route.start = { lat: start.lat, lng: start.lng };
    route.dest = { lat: dest.lat, lng: dest.lng };
    route.directStartKm = haversineKm(start, dest);
    route.at = Date.now();
    if (route.source !== 'straight') routeCache = { key, at: route.at, route };
    return route;
  }

  async function updateRouteInfo() {
    if (!currentDest) return;
    const seq = ++routeSeq;
    const dest = currentDest;
    const start = mapState.lastPos ? { lat: mapState.lastPos.lat, lng: mapState.lastPos.lng } : { lat: DEFAULT_VIEW.lat, lng: DEFAULT_VIEW.lng };
    const startName = mapState.lastPos ? '현재 위치' : '어등대리점';
    const km = haversineKm(start, dest);
    if (mapState.initialized) routeInfoHtml('자동차 경로를 계산하는 중…', tmapKey() ? 'TMAP 자동차 경로안내 API 호출 중' : '무료 공개 경로(OSRM)로 찾는 중', false);
    if (guidance.active && guidance.dest === dest) setMiniRouteMeta('경로를 찾는 중…');
    let route;
    try { route = await computeRoute(start, dest, startName); }
    catch (e) { route = straightRoute(start, dest); route.start = start; route.dest = dest; route.directStartKm = km; }
    if (seq !== routeSeq || currentDest !== dest) return;
    applyRoute(route, { startName });
  }

  function applyRoute(route, ctx) {
    const warn = route.source === 'straight';
    const main = warn
      ? `직선 ${distText(route.distance)} · 약 ${fmtDuration(route.duration)} (추정)`
      : `${distText(route.distance)} · 약 ${fmtDuration(route.duration)}${route.duration ? '' : ' (시간 미정)'}`;
    const fareBit = route.source === 'tmap' && route.fare ? ` · 통행료 ${Number(route.fare).toLocaleString()}원` : '';
    const sub = route.source === 'tmap'
      ? `자동차 경로 · TMAP 기준 · 출발 ${ctx.startName}${fareBit}`
      : route.source === 'osrm'
        ? `자동차 경로 · OSRM(무료 공개 경로) 기준 · 출발 ${ctx.startName}`
        : `직선 안내선(도로 경로를 받지 못함) · 도심 평균 30km/h 추정 · 출발 ${ctx.startName}`;
    routeInfoHtml(main, sub, warn);
    if (mapState.initialized) drawMainRoute(route);
    if (guidance.active && currentDest) {
      guidance.dest = currentDest;
      guidance.route = route;
      drawMiniRoute(route);
      updateMiniRouteBar();
    }
  }

  function drawMainRoute(route) {
    clearLeafletRoute(); clearTmapRoute();
    const pts = route && Array.isArray(route.points) ? route.points : [];
    if (pts.length < 2) return;
    const dashed = route.source === 'straight';
    if (mapState.engine === 'leaflet' && mapState.leaflet) {
      const latlngs = thinPoints(pts.filter((p) => Array.isArray(p) && p.length >= 2 && isFinite(p[0]) && isFinite(p[1])), 1500);
      if (latlngs.length < 2) return;
      try {
        const group = L.layerGroup();
        if (!dashed) L.polyline(latlngs, { color: '#ffffff', weight: 9, opacity: 0.5, lineJoin: 'round', interactive: false }).addTo(group);
        L.polyline(latlngs, { color: dashed ? '#f5b942' : '#3b8cff', weight: 6, opacity: 0.9, lineJoin: 'round', dashArray: dashed ? '10 10' : null }).addTo(group);
        group.addTo(mapState.leaflet);
        mapState.routeLayer = group;
        mapState.leaflet.fitBounds(L.latLngBounds(latlngs), { padding: [46, 46] });
      } catch (e) {}
    } else if (mapState.engine === 'tmap' && mapState.tmap && window.Tmapv2 && window.Tmapv2.Polyline && window.Tmapv2.LatLng) {
      try {
        const path = thinPoints(pts, 600)
          .map((p) => new window.Tmapv2.LatLng(Number(p[0]), Number(p[1])))
          .filter((ll) => isFinite(ll._lat) && isFinite(ll._lng));
        if (path.length < 2) return;
        const line = new window.Tmapv2.Polyline({ path, strokeColor: dashed ? '#f5b942' : '#3b8cff', strokeWeight: 6, map: mapState.tmap });
        mapState.tmapRoutePolylines.push(line);
      } catch (e) {}
    }
  }

  // ---------- 홈 미니 지도 안의 경로선 (v2.1) ----------
  function clearMiniRoute() {
    if (miniState.routeLayer && miniState.leaflet) {
      try { miniState.leaflet.removeLayer(miniState.routeLayer); } catch (e) {}
    }
    miniState.routeLayer = null;
    (miniState.tmapRoutePolylines || []).forEach((p) => { try { p.setMap(null); } catch (e) {} });
    miniState.tmapRoutePolylines = [];
  }

  function drawMiniRoute(route) {
    clearMiniRoute();
    const pts = route && Array.isArray(route.points) ? route.points : [];
    if (pts.length < 2) return;
    const dashed = route.source === 'straight';
    if (miniState.engine === 'leaflet' && miniState.leaflet) {
      const latlngs = thinPoints(pts.filter((p) => Array.isArray(p) && p.length >= 2 && isFinite(p[0]) && isFinite(p[1])), 800);
      if (latlngs.length < 2) return;
      try {
        const group = L.layerGroup();
        if (!dashed) L.polyline(latlngs, { color: '#ffffff', weight: 8, opacity: 0.5, lineJoin: 'round', interactive: false }).addTo(group);
        L.polyline(latlngs, { color: dashed ? '#f5b942' : '#3b8cff', weight: 5, opacity: 0.95, lineJoin: 'round', dashArray: dashed ? '8 8' : null, interactive: false }).addTo(group);
        group.addTo(miniState.leaflet);
        miniState.routeLayer = group;
        try {
          const size = miniState.leaflet.getSize();
          if (size && size.x > 0) {
            // 상단의 음성 버튼 + 길안내 바에 경로가 가리지 않도록 바 높이만큼 위쪽 여백을 준다
            const bar = $('#miniRouteBar');
            const mapRect = miniState.leaflet.getContainer().getBoundingClientRect();
            let topPad = 64;
            if (bar && !bar.hidden) {
              const br = bar.getBoundingClientRect();
              topPad = clamp(Math.round(br.bottom - mapRect.top + 10), 48, Math.max(48, Math.floor(size.y * 0.56)));
            }
            miniState.leaflet.fitBounds(L.latLngBounds(latlngs), { paddingTopLeft: [24, topPad], paddingBottomRight: [24, 58] });
          }
        } catch (e) {}
      } catch (e) {}
    } else if (miniState.engine === 'tmap' && miniState.tmap && window.Tmapv2 && window.Tmapv2.Polyline && window.Tmapv2.LatLng) {
      try {
        const path = thinPoints(pts, 500)
          .map((p) => new window.Tmapv2.LatLng(Number(p[0]), Number(p[1])))
          .filter((ll) => isFinite(ll._lat) && isFinite(ll._lng));
        if (path.length < 2) return;
        const line = new window.Tmapv2.Polyline({ path, strokeColor: dashed ? '#f5b942' : '#3b8cff', strokeWeight: 5, map: miniState.tmap });
        miniState.tmapRoutePolylines.push(line);
      } catch (e) {}
    }
  }

  // ---------- 길안내 바(작은 지도) · 상태 ----------
  function providerId() { return PROVIDERS[state.settings.provider] ? state.settings.provider : 'tmap'; }
  function providerLabel() { return PROVIDERS[providerId()].name; }

  function guidanceRemaining(route) {
    if (!route) return null;
    let dist = route.distance, dur = route.duration;
    if (route.directStartKm > 0.05 && mapState.lastPos && route.dest) {
      const direct = haversineKm({ lat: mapState.lastPos.lat, lng: mapState.lastPos.lng }, route.dest);
      const ratio = clamp(direct / route.directStartKm, 0.02, 1);
      dist = dist * ratio;
      if (dur) dur = dur * ratio;
    }
    return { distance: dist, duration: dur };
  }

  function routeMetaText(route) {
    if (!route) return '경로를 찾는 중…';
    const rem = guidanceRemaining(route);
    const d = distText(rem.distance);
    const t = rem.duration ? `약 ${fmtDuration(rem.duration)}` : '시간 미정';
    const src = route.source === 'tmap' ? 'TMAP' : route.source === 'osrm' ? 'OSRM' : '직선 추정';
    return `${d} · ${t} · ${src}`;
  }

  function setMiniRouteMeta(text) {
    const el = $('#miniRouteMeta');
    if (el) el.textContent = text;
  }

  function updateMiniRouteBar() {
    const bar = $('#miniRouteBar');
    if (!bar) return;
    if (!guidance.active || !currentDest) { bar.hidden = true; return; }
    bar.hidden = false;
    const nameEl = $('#miniRouteName');
    if (nameEl) nameEl.textContent = currentDest.name || '목적지';
    setMiniRouteMeta(routeMetaText(guidance.route));
    const openBtn = $('#miniOpenAppBtn');
    if (openBtn) openBtn.textContent = `${providerLabel()} 앱 열기`;
    bar.classList.toggle('is-straight', !!(guidance.route && guidance.route.source === 'straight'));
  }

  function renderGuidanceUI() {
    const active = !!guidance.active;
    const actions = $('#routeActions');
    if (actions) actions.hidden = !active;
    const navOpenL = $('#navOpenAppLabel');
    if (navOpenL) navOpenL.textContent = `${providerLabel()} 앱 열기`;
    const inlineHint = $('#routeInlineHint');
    if (inlineHint) {
      inlineHint.textContent = active
        ? '작은 지도에 경로를 표시하고 있어요. 실제 음성 턴바이턴 안내는 ‘앱 열기’ 버튼으로 넘어가요.'
        : '경로는 이 화면과 홈 미니 지도에 바로 그려지고, 외부 내비 앱은 ‘앱 열기’를 눌렀을 때만 열려요.';
    }
    updateMiniRouteBar();
  }

  /* ============================== 실시간 교통정보 ============================== */

  function updateTrafficBtn() {
    const btn = $('#trafficBtn');
    if (!btn) return;
    const on = !!state.settings.traffic && !!tmapKey();
    btn.setAttribute('aria-pressed', String(on));
  }

  function trafficColor(congestion) {
    switch (Number(congestion)) {
      case 1: return '#22c55e';
      case 2: return '#a3e635';
      case 3: return '#fb923c';
      case 4: return '#ef4444';
      default: return '#94a3b8';
    }
  }

  function scheduleTrafficRefresh(delay, force) {
    if (!state.settings.traffic || !tmapKey()) return;
    clearTimeout(mapState.trafficTimer);
    mapState.trafficTimer = setTimeout(() => refreshTraffic(!!force), delay == null ? 300 : delay);
  }

  async function refreshTraffic(force) {
    if (!state.settings.traffic || !tmapKey()) return;
    if (!mapState.initialized) return;
    if (mapState.trafficBusy) return;
    if (!force && Date.now() - mapState.trafficLastAt < 6000) return;
    mapState.trafficBusy = true;
    mapState.trafficLastAt = Date.now();
    const center = getMapCenter();
    const z = getMapZoom();
    const zoomForTmap = mapState.engine === 'tmap' ? clamp(Math.round(z), 8, 18) : clamp(Math.round(z) + 2, 8, 18);
    try {
      let features = null;
      try {
        const data = await tmapFetchJson('/tmap/traffic', {
          version: 1, reqCoordType: 'WGS84GEO', resCoordType: 'WGS84GEO',
          trafficType: 'AUTO', zoomLevel: zoomForTmap, centerLat: center.lat, centerLon: center.lng
        });
        features = Array.isArray(data.features) ? data.features : [];
      } catch (e) { features = null; }
      if ((features === null || !features.length) && mapState.engine === 'leaflet' && mapState.leaflet) {
        try {
          const b = mapState.leaflet.getBounds();
          const data2 = await tmapFetchJson('/tmap/traffic', {
            version: 1, reqCoordType: 'WGS84GEO', resCoordType: 'WGS84GEO',
            minLat: b.getSouth(), minLon: b.getWest(), maxLat: b.getNorth(), maxLon: b.getEast(),
            zoomLevel: zoomForTmap
          });
          const f2 = Array.isArray(data2.features) ? data2.features : [];
          if (f2.length || features === null) features = f2;
        } catch (e) { /* 첫 요청 결과 유지 */ }
      }
      if (features === null) throw new Error('traffic_failed');
      if (!state.settings.traffic) return;
      drawTraffic(features);
      if (!features.length) {
        showToast('이 위치에는 표시할 교통정보가 없어요. 지도를 조금 넓히거나 옮겨 보세요.', { ms: 2600 });
      }
    } catch (e) {
      if (state.settings.traffic) {
        state.settings.traffic = false;
        saveState();
        updateTrafficBtn();
        clearLeafletTraffic(); clearTmapTraffic();
        showToast('실시간 교통정보를 불러오지 못해 껐어요. TMAP AppKey 권한과 무료 쿼터를 확인해 주세요.', { warn: true, ms: 3600 });
      }
    } finally {
      mapState.trafficBusy = false;
    }
  }

  function drawTraffic(features) {
    const lines = features.filter((f) => f && f.geometry && f.geometry.type === 'LineString' && Array.isArray(f.geometry.coordinates)).slice(0, 800);
    if (mapState.engine === 'leaflet' && mapState.leaflet) {
      clearLeafletTraffic();
      const group = L.layerGroup();
      lines.forEach((f) => {
        const pts = f.geometry.coordinates.map((c) => [Number(c[1]), Number(c[0])]).filter((p) => isFinite(p[0]) && isFinite(p[1]));
        if (pts.length < 2) return;
        const color = trafficColor(f.properties ? f.properties.congestion : 0);
        L.polyline(pts, { color, weight: 5, opacity: 0.86, interactive: false }).addTo(group);
      });
      group.addTo(mapState.leaflet);
      mapState.trafficGroup = group;
    } else if (mapState.engine === 'tmap' && mapState.tmap && window.Tmapv2 && window.Tmapv2.Polyline && window.Tmapv2.LatLng) {
      clearTmapTraffic();
      lines.forEach((f) => {
        try {
          const coords = f.geometry.coordinates;
          const step = Math.max(1, Math.floor(coords.length / 300));
          const path = coords.filter((_, i) => i % step === 0 || i === coords.length - 1)
            .map((c) => new window.Tmapv2.LatLng(Number(c[1]), Number(c[0])));
          if (path.length < 2) return;
          const color = trafficColor(f.properties ? f.properties.congestion : 0);
          const line = new window.Tmapv2.Polyline({ path, strokeColor: color, strokeWeight: 5, map: mapState.tmap });
          mapState.tmapTrafficPolylines.push(line);
        } catch (e) {}
      });
    }
  }

  async function toggleTraffic() {
    const key = tmapKey();
    if (!key) {
      showToast('실시간 교통정보 레이어는 TMAP AppKey를 연결하면 표시돼요. 설정에서 입력해 보세요.', { warn: true, ms: 3600 });
      updateTrafficBtn();
      return;
    }
    const next = !state.settings.traffic;
    state.settings.traffic = next;
    saveState();
    updateTrafficBtn();
    if (!next) {
      clearLeafletTraffic(); clearTmapTraffic();
      showToast('실시간 교통정보 레이어를 껐어요.');
      return;
    }
    const btn = $('#trafficBtn');
    if (btn) btn.classList.add('is-busy');
    await refreshTraffic(true);
    if (btn) btn.classList.remove('is-busy');
    if (state.settings.traffic) showToast('실시간 교통정보 레이어를 켰어요.');
  }

  /* ============================== 내 위치 (v2.1 자동 GPS · 추적) ============================== */

  function updateGeoUI() {
    const chip = $('#gpsChip');
    if (!chip) return;
    let text = 'GPS 대기 중', warn = false, title = '내 위치를 확인하고 있어요.';
    const acc = mapState.lastPos && mapState.lastPos.accuracy ? Math.round(mapState.lastPos.accuracy) : 0;
    switch (geo.status) {
      case 'tracking':
        text = geo.follow ? `GPS 내 위치${acc ? ` ±${acc}m` : ''}` : 'GPS · 자유 이동';
        title = geo.follow
          ? '내 위치를 따라가는 중이에요. 지도를 끌면 자동 따라가기가 잠시 멈춰요.'
          : '지도를 직접 옮겨 자동 따라가기를 멈췄어요. ‘내 위치’를 누르면 다시 따라가요.';
        break;
      case 'requesting':
        text = 'GPS 내 위치 확인 중…';
        title = 'GPS로 현재 위치를 찾고 있어요.';
        break;
      case 'denied':
        text = '위치 권한 없음 · 기본 위치'; warn = true;
        title = '위치 권한이 허용되지 않아 어등대리점 기준 좌표로 표시해요. 주소창 왼쪽 위치 아이콘에서 허용으로 바꿀 수 있어요.';
        break;
      case 'timeout':
        text = 'GPS 지연 · 기본 위치'; warn = true;
        title = 'GPS 응답이 없어 어등대리점 기준 좌표로 표시해요. 잠시 후 ‘내 위치’를 눌러 다시 시도해 보세요.';
        break;
      case 'unavailable':
        text = 'GPS 미지원 · 기본 위치'; warn = true;
        title = '이 브라우저·환경에서는 위치 기능을 쓸 수 없어 어등대리점 기준 좌표로 표시해요.';
        break;
      case 'error':
        text = 'GPS 오류 · 기본 위치'; warn = true;
        title = '위치를 받지 못해 어등대리점 기준 좌표로 표시해요.';
        break;
      default:
        text = 'GPS 대기 중';
    }
    chip.textContent = text;
    chip.classList.toggle('is-warn', warn);
    chip.title = title;
  }

  function recenterMainTo(pos, opts) {
    if (!pos) return;
    const o = opts || {};
    const zoom = o.zoom || FOLLOW_ZOOM;
    if (mapState.engine === 'leaflet' && mapState.leaflet) {
      try { mapState.leaflet.setView([pos.lat, pos.lng], zoom, { animate: o.animate !== false }); } catch (e) {}
    } else if (mapState.engine === 'tmap' && mapState.tmap && window.Tmapv2) {
      tmapCenterOn(mapState.tmap, pos, zoom);
    }
  }

  function recenterMiniTo(pos, opts) {
    if (!pos) return;
    const o = opts || {};
    const zoom = o.zoom || FOLLOW_ZOOM;
    if (miniState.engine === 'leaflet' && miniState.leaflet) {
      try { miniState.leaflet.setView([pos.lat, pos.lng], zoom, { animate: o.animate !== false }); } catch (e) {}
    } else if (miniState.engine === 'tmap' && miniState.tmap && window.Tmapv2) {
      tmapCenterOn(miniState.tmap, pos, zoom);
    }
  }

  // 사용자가 지도를 손으로 끌면 자동 따라가기(autoFollow) 해제 — ‘내 위치’를 누르면 다시 추적 모드 + 줌 16
  function onMapUserDrag() {
    if (!geo.follow) return;
    geo.follow = false;
    updateGeoUI();
  }

  // v2.2: TMAP SDK dragstart 이벤트가 없는 버전·WebView도 있어, 지도 캔버스에서의 포인터/터치 이동도 함께 감지한다.
  // (프로그램에 의한 setCenter/setZoom은 포인터 이벤트를 만들지 않으므로 사용자 드래그만 걸린다)
  function bindMapDragGuard() {
    [['.mini-map-wrap', '#miniMap'], ['.map-wrap', '#map']].forEach(([wrapSel, canvasSel]) => {
      const wrap = $(wrapSel);
      if (!wrap || wrap.__pleosDragGuard) return;
      wrap.__pleosDragGuard = true;
      let down = null;
      const begin = (target, x, y) => {
        if (!(target && target.closest && target.closest(canvasSel))) { down = null; return; }
        down = { x, y };
      };
      const move = (x, y) => {
        if (!down) return;
        if (Math.hypot(x - down.x, y - down.y) > 10) { down = null; onMapUserDrag(); }
      };
      wrap.addEventListener('pointerdown', (ev) => begin(ev.target, ev.clientX, ev.clientY));
      window.addEventListener('pointermove', (ev) => move(ev.clientX, ev.clientY));
      window.addEventListener('pointerup', () => { down = null; });
      window.addEventListener('pointercancel', () => { down = null; });
      wrap.addEventListener('touchstart', (ev) => { const t = ev.touches && ev.touches[0]; if (t) begin(ev.target, t.clientX, t.clientY); }, { passive: true });
      wrap.addEventListener('touchmove', (ev) => { const t = ev.touches && ev.touches[0]; if (t) move(t.clientX, t.clientY); }, { passive: true });
      wrap.addEventListener('touchend', () => { down = null; }, { passive: true });
    });
  }

  function resumeGeoFollow() {
    geo.follow = true;
    if (mapState.lastPos) {
      recenterMainTo(mapState.lastPos, { animate: false, zoom: FOLLOW_ZOOM });
      recenterMiniTo(mapState.lastPos, { animate: false, zoom: FOLLOW_ZOOM });
    }
    updateGeoUI();
  }

  function geoErrorMessage(err, manual) {
    const code = err && err.code;
    if (code === 1) return manual
      ? '위치 권한이 거부됐어요. 브라우저 주소창 왼쪽의 위치 아이콘에서 ‘허용’으로 바꿔 주세요.'
      : '위치 권한이 거부됐어요 · 기본 위치(어등대리점)로 표시해요.';
    if (code === 3) return manual
      ? '위치를 확인하는 데 시간이 걸려요. 실내라면 잠시 후 다시 시도해 주세요.'
      : 'GPS 응답이 늦어요 · 기본 위치(어등대리점)로 표시해요.';
    return manual
      ? '현재 위치를 가져오지 못했어요. 잠시 후 다시 시도해 주세요.'
      : 'GPS 위치를 받지 못했어요 · 기본 위치(어등대리점)로 표시해요.';
  }

  function removeMeMarkers() {
    if (mapState._meMarker && mapState.leafletMarkers) { try { mapState.leafletMarkers.removeLayer(mapState._meMarker); } catch (e) {} }
    mapState._meMarker = null;
    if (mapState._tmapMe) { try { mapState._tmapMe.setMap(null); } catch (e) {} }
    mapState._tmapMe = null;
  }

  // GPS 권한 거부/미지원/타임아웃일 때만 조용히 어등대리점 기본 좌표로 폴백 (팝업 없이 배지·상태 문구만)
  function fallbackToDealer(reason) {
    geo.status = reason || 'error';
    geo.follow = true;
    if (!geo.hasFix) {
      mapState.lastPos = null;
      removeMeMarkers();
      try { drawMiniMarkers(); } catch (e) {}
      if (!currentDest && !guidance.active) {
        recenterMainTo(DEFAULT_VIEW, { animate: false, zoom: DEFAULT_VIEW.zoom });
        recenterMiniTo(DEFAULT_VIEW, { animate: false, zoom: DEFAULT_VIEW.zoom });
      }
    }
    updateGeoUI();
  }

  function handleGeoPosition(pos, manual) {
    if (!pos || !pos.coords) return;
    const c = pos.coords;
    const lat = Number(c.latitude), lng = Number(c.longitude);
    if (!isFinite(lat) || !isFinite(lng)) return;
    mapState.lastPos = { lat, lng, accuracy: Number(c.accuracy) || 0, ts: Date.now() };
    geo.hasFix = true;
    geo.status = 'tracking';
    geo.lastError = '';
    if (manual) geo.follow = true;
    saveStoredPos(mapState.lastPos);
    placeMeMarker(mapState.lastPos);
    try { drawMiniMarkers(); } catch (e) {}
    // v2.2: autoFollow(geo.follow) 기본 ON — 길안내 중이 아니면 매 위치 업데이트마다 TMAP·Leaflet 모두
    //       현재 GPS 좌표 중심 + 주행 줌 16으로 따라간다. (정지 중이어도 위치 갱신마다 마커·중심 동기화)
    const canAutoFollow = geo.follow && !guidance.active && !currentDest;
    if (canAutoFollow) {
      recenterMainTo(mapState.lastPos, { animate: true, zoom: FOLLOW_ZOOM });
      recenterMiniTo(mapState.lastPos, { animate: true, zoom: FOLLOW_ZOOM });
    } else if (manual) {
      recenterMainTo(mapState.lastPos, { animate: false, zoom: FOLLOW_ZOOM });
      recenterMiniTo(mapState.lastPos, { animate: false, zoom: FOLLOW_ZOOM });
    }
    updateGeoUI();
    if (guidance.active) updateMiniRouteBar();
    if (manual) {
      const acc = Math.round(c.accuracy || 0);
      showToast(`현재 위치로 이동했어요.${acc ? ` (GPS 오차 ±${acc}m)` : ''}`);
      if (currentDest) updateRouteInfo();
    }
  }

  function handleGeoError(err, manual) {
    if (manual) return; // 수동 호출은 locateUser에서 토스트로 안내
    const code = err && err.code;
    if (geo.hasFix) {
      // 이미 위치를 잡은 뒤의 일시적 오류는 화면을 되돌리지 않는다
      geo.lastError = String(code || 'error');
      updateGeoUI();
      return;
    }
    if (code === 1) {
      if (geo.watchId != null && navigator.geolocation) { try { navigator.geolocation.clearWatch(geo.watchId); } catch (e) {} }
      geo.watchId = null;
      fallbackToDealer('denied');
    } else if (code === 3) {
      fallbackToDealer('timeout');
    } else {
      fallbackToDealer('error');
    }
  }

  function startGeoTracking() {
    if (geo.watchId != null) return;
    geo.status = 'requesting';
    updateGeoUI();
    const opts = { enableHighAccuracy: true, timeout: 12000, maximumAge: 8000 };
    try {
      navigator.geolocation.getCurrentPosition((pos) => handleGeoPosition(pos, false), (err) => handleGeoError(err, false), opts);
      geo.watchId = navigator.geolocation.watchPosition(
        (pos) => handleGeoPosition(pos, false),
        (err) => handleGeoError(err, false),
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 4000 }
      );
    } catch (e) {
      fallbackToDealer('error');
    }
  }

  // 첫 로드: 권한이 이미 허용돼 있거나 요청 가능하면 자동으로 GPS를 잡는다 (거부 상태면 조용히 기본 위치)
  async function initGeo() {
    if (!('geolocation' in navigator)) { fallbackToDealer('unavailable'); return; }
    if (!window.isSecureContext) { fallbackToDealer('unavailable'); return; }
    let perm = 'prompt';
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const st = await navigator.permissions.query({ name: 'geolocation' });
        perm = st && st.state ? st.state : 'prompt';
      }
    } catch (e) { perm = 'prompt'; }
    if (perm === 'denied') { fallbackToDealer('denied'); return; }
    startGeoTracking();
  }

  // ‘내 위치’ 버튼: 추적 모드로 복귀 + 즉시 현재 위치로 이동
  function locateUser() {
    return new Promise((resolve) => {
      if (!('geolocation' in navigator)) {
        showToast('이 브라우저는 위치 기능을 지원하지 않아요.', { warn: true });
        resolve(null); return;
      }
      if (!window.isSecureContext) {
        showToast('위치 기능은 https:// 주소나 localhost에서만 동작해요.', { warn: true, ms: 3400 });
        resolve(null); return;
      }
      const btn = $('#locateBtn');
      if (btn) btn.classList.add('is-busy');
      geo.follow = true;
      // v2.2: ‘내 위치’ 즉시 복귀 — GPS 응답을 기다리지 않고 이미 알고 있는 마지막 좌표로 바로 중심·줌 16
      if (mapState.lastPos) {
        recenterMainTo(mapState.lastPos, { animate: false, zoom: FOLLOW_ZOOM });
        recenterMiniTo(mapState.lastPos, { animate: false, zoom: FOLLOW_ZOOM });
        updateGeoUI();
      }
      try {
        navigator.geolocation.getCurrentPosition((pos) => {
          if (btn) btn.classList.remove('is-busy');
          handleGeoPosition(pos, true);
          resolve(mapState.lastPos);
        }, (err) => {
          if (btn) btn.classList.remove('is-busy');
          showToast(geoErrorMessage(err, true), { warn: true, ms: 4400 });
          resolve(null);
        }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
      } catch (e) {
        if (btn) btn.classList.remove('is-busy');
        showToast('현재 위치를 가져오지 못했어요. 잠시 후 다시 시도해 주세요.', { warn: true });
        resolve(null);
      }
    });
  }

  /* ============================== 길안내 딥링크 ============================== */

  function buildDeepLinks(dest, provider) {
    const key = tmapKey();
    const name = encodeURIComponent(dest.name || '목적지');
    const hasCoord = Number.isFinite(dest.lat) && Number.isFinite(dest.lng);
    const lat = dest.lat, lng = dest.lng;
    const pos = mapState.lastPos;
    const gmapWeb = hasCoord
      ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`
      : `https://www.google.com/maps/dir/?api=1&destination=${name}&travelmode=driving`;

    switch (provider) {
      case 'kakao': {
        const sp = pos ? `&sp=${pos.lat},${pos.lng}` : '';
        const deep = hasCoord ? `kakaomap://route?ep=${lat},${lng}${sp}&by=CAR` : `kakaomap://search?q=${name}`;
        const web = hasCoord ? `https://map.kakao.com/link/to/${name},${lat},${lng}` : `https://map.kakao.com/?q=${name}`;
        return { deep, web };
      }
      case 'naver': {
        const s = pos ? `&slat=${pos.lat}&slng=${pos.lng}&sname=${encodeURIComponent('현재 위치')}` : '';
        const deep = hasCoord ? `nmap://route/car?dlat=${lat}&dlng=${lng}&dname=${name}${s}&appname=kr.pleospad.web` : `nmap://search?query=${name}&appname=kr.pleospad.web`;
        const web = `https://map.naver.com/p/search/${name}`;
        return { deep, web };
      }
      case 'google':
        return { deep: gmapWeb, web: gmapWeb };
      case 'tmap':
      default: {
        let deep;
        if (key && hasCoord) {
          deep = `https://apis.openapi.sk.com/tmap/app/routes?appKey=${encodeURIComponent(key)}&name=${name}&lon=${lng}&lat=${lat}`;
        } else if (hasCoord) {
          deep = `tmap://route?goalname=${name}&goalx=${lng}&goaly=${lat}`;
        } else {
          deep = `tmap://search?query=${name}`;
        }
        return { deep, web: gmapWeb };
      }
    }
  }

  // v2.1: ‘길안내 시작’은 외부로 튀지 않고 현재 화면의 작은 지도(홈 미니 지도 포함) 안에 경로를 그린다
  function launchGuidance() {
    if (!currentDest) {
      showToast('먼저 목적지를 검색해서 골라 주세요.', { warn: true });
      const input = $('#destInput');
      if (input) input.focus();
      return;
    }
    const pName = providerLabel();
    addRecent(currentDest);
    // v2: 길안내 시작 음성 안내 (라라)
    speak(`${withRo(currentDest.name)} ${pName} 길안내를 시작합니다.`);
    guidance.active = true;
    guidance.dest = currentDest;
    guidance.route = null;
    guidance.seq++;
    renderGuidanceUI();
    placeMarker(currentDest);
    updateMiniView(currentDest);
    updateRouteInfo();
  }

  function endGuidance(opts) {
    if (!guidance.active) return;
    guidance.active = false;
    guidance.route = null;
    guidance.dest = null;
    guidance.seq++;
    clearMiniRoute();
    clearLeafletRoute(); clearTmapRoute();
    renderGuidanceUI();
    resumeGeoFollow();
    if (!(opts && opts.silent)) {
      showToast('길안내를 종료했어요.');
      speak('길안내를 종료했습니다.');
    }
  }

  // 외부 내비 앱은 ‘티맵 앱 열기’ 등 보조 버튼을 눌렀을 때만 연다
  function openExternalNav() {
    if (!currentDest) {
      showToast('먼저 목적지를 검색해서 골라 주세요.', { warn: true });
      return;
    }
    const provider = providerId();
    const pName = providerLabel();
    addRecent(currentDest);
    const { deep, web } = buildDeepLinks(currentDest, provider);
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

    if (provider === 'google') {
      window.open(web, '_blank', 'noopener');
      showToast(`${pName}로 길안내를 열어요.`);
      return;
    }
    if (!isMobile) {
      window.open(web, '_blank', 'noopener');
      showToast(`${pName} 앱 대신 웹 지도로 열었어요. 휴대폰에서는 ${pName} 앱으로 바로 연결돼요.`, { ms: 3400 });
      return;
    }
    // 휴대폰: 앱 딥링크 시도 → 1.3초 안에 앱으로 넘어가지 않으면 웹 지도로 폴백
    let left = false;
    const onVis = () => { if (document.hidden) left = true; };
    document.addEventListener('visibilitychange', onVis);
    showToast(`${withRo(pName)} 길안내 앱을 여는 중…`);
    try { window.location.href = deep; } catch (e) {}
    setTimeout(() => {
      document.removeEventListener('visibilitychange', onVis);
      if (left || document.hidden) return;
      try { window.location.href = web; } catch (e) {}
    }, 1300);
  }

  /* ============================== GPS 속도계 ============================== */

  const speedo = { on: false, watchId: null, last: null };

  function speedoStatus(text, isError) {
    const el = $('#speedStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-error', !!isError);
  }

  function setSpeedButton(on) {
    const btn = $('#speedToggle');
    const card = $('.speedo-card');
    if (btn) {
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? '속도계 끄기' : '속도계 켜기';
      btn.classList.toggle('primary', !on);
      btn.classList.toggle('ghost', on);
    }
    if (card) card.classList.toggle('is-live', on);
  }

  function speedoHandlePosition(pos) {
    const c = pos.coords;
    let speedMs = (typeof c.speed === 'number' && isFinite(c.speed) && c.speed >= 0) ? c.speed : null;
    if (speedMs == null) {
      if (speedo.last) {
        const dt = (pos.timestamp - speedo.last.ts) / 1000;
        if (dt >= 0.4 && dt <= 30) {
          const km = haversineKm({ lat: speedo.last.lat, lng: speedo.last.lng }, { lat: c.latitude, lng: c.longitude });
          speedMs = (km * 1000) / dt;
        }
      }
    }
    speedo.last = { lat: c.latitude, lng: c.longitude, ts: pos.timestamp };
    if (speedMs == null) {
      // coords.speed가 없는 기기(첫 수신·갱신 간격이 너무 짧은 경우)는 정지(0)로 보고 표시
      speedMs = 0;
    }
    let kmh = speedMs * 3.6;
    if (kmh < 1.5) kmh = 0; // 정지 노이즈 컷
    const v = Math.round(kmh);
    const valEl = $('#speedValue');
    if (valEl) valEl.textContent = String(v);
    const card = $('.speedo-card');
    if (card) card.classList.toggle('is-moving', v >= 1);
    const acc = Math.round(c.accuracy || 0);
    speedoStatus(v >= 1 ? `GPS 수신 중${acc ? ` · 오차 ±${acc}m` : ''}` : `정지 상태 · GPS 수신 중${acc ? ` · 오차 ±${acc}m` : ''}`);
  }

  function speedoHandleError(err) {
    if (err && err.code === 1) {
      stopSpeedo();
      speedoStatus('위치 권한이 거부됐어요. 브라우저 설정에서 이 사이트의 위치를 ‘허용’으로 바꿔 주세요.', true);
      showToast('위치 권한이 없어 속도계를 켤 수 없어요.', { warn: true, ms: 3400 });
      return;
    }
    speedoStatus(err && err.code === 3 ? 'GPS 신호를 기다리는 중이에요…' : '위치 신호를 받지 못했어요. 잠시 후 다시 시도해 주세요.', true);
  }

  function stopSpeedo() {
    if (speedo.watchId != null && navigator.geolocation) {
      try { navigator.geolocation.clearWatch(speedo.watchId); } catch (e) {}
    }
    speedo.watchId = null; speedo.on = false; speedo.last = null;
    setSpeedButton(false);
    const card = $('.speedo-card'); if (card) card.classList.remove('is-moving');
    const valEl = $('#speedValue'); if (valEl) valEl.textContent = '--';
  }

  function startSpeedo() {
    if (!('geolocation' in navigator)) {
      speedoStatus('이 브라우저는 위치 기능을 지원하지 않아요.', true);
      return;
    }
    if (!window.isSecureContext) {
      speedoStatus('GPS 속도계는 https:// 주소나 localhost에서만 동작해요.', true);
      showToast('GPS 속도계는 https:// 또는 localhost에서만 켜져요.', { warn: true, ms: 3600 });
      return;
    }
    speedo.on = true; speedo.last = null;
    setSpeedButton(true);
    speedoStatus('GPS 위치를 찾는 중…');
    const valEl = $('#speedValue'); if (valEl) valEl.textContent = '--';
    try {
      speedo.watchId = navigator.geolocation.watchPosition(speedoHandlePosition, speedoHandleError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
    } catch (e) {
      stopSpeedo();
      speedoStatus('속도계를 시작하지 못했어요.', true);
    }
  }

  function toggleSpeedo() {
    if (speedo.on) {
      stopSpeedo();
      speedoStatus('꺼짐 · 켜면 현재 속도를 실시간으로 보여줘요.');
      return;
    }
    startSpeedo();
  }

  /* ============================== TMAP AppKey · 모드 UI ============================== */

  function tmapFailMessage() {
    if (mapState.tmapStatus !== 'failed') return '';
    const stage = mapState.tmapFailStage || 'unknown';
    const code = mapState.tmapFailCode || stage;
    const base = {
      script_error: 'TMAP 로더 스크립트(jsv2)를 내려받지 못했어요. 인터넷 연결·광고 차단 확장·키 상태(403 등)를 확인하세요.',
      timeout: 'TMAP 로더 스크립트 응답이 10초 안에 오지 않았어요. 네트워크가 느리거나 차단됐을 수 있어요.',
      sub_script_error: 'TMAP 로더는 실행됐지만 본체 스크립트(tmapjs2.min.js)를 내려받지 못했어요. topopentile*.tmap.co.kr 차단 여부를 확인하세요.',
      sub_timeout: 'TMAP 본체 스크립트(tmapjs2.min.js) 응답이 시간 안에 오지 않았어요.',
      sdk_missing: 'TMAP 로더는 실행됐지만 Tmapv2.Map 이 준비되지 않았어요. (2단계 스크립트가 document.write 차단 등으로 붙지 못한 경우)',
      map_create_error: 'TMAP 지도 객체를 만들지 못했어요. 키 권한(무료 상품 신청)·도메인 등록·무료 쿼터를 확인하세요.',
      render_failed: 'TMAP 지도 객체는 만들어졌지만 2.5초 안에 화면에 그려지지 않았어요.'
    }[stage] || 'TMAP 지도 연결에 실패했어요.';
    return `${base} [진단 코드: ${code}]`;
  }

  const TMAP_STAGE_LABEL = {
    idle: '아직 시도 전', loader: '로더 스크립트 요청 중', loader_ok: '로더 실행됨', sub_loading: '본체 스크립트(tmapjs2) 로드 중',
    sdk_ready: 'SDK 준비됨 · 지도 생성 중', ok: '연결 완료',
    script_error: '실패 · 로더 스크립트 로드', timeout: '실패 · 로더 시간 초과',
    sub_script_error: '실패 · 본체 스크립트 로드', sub_timeout: '실패 · 본체 시간 초과',
    sdk_missing: '실패 · Tmapv2.Map 없음', map_create_error: '실패 · 지도 생성 예외', render_failed: '실패 · 화면에 그려지지 않음'
  };

  function refreshModeUI() {
    const key = tmapKey();
    const st = mapState.tmapStatus;
    let statusText = '기본 지도 모드';
    let badgeText = '기본 지도';
    let badgeClass = '';
    let noticeKind = '';
    let noticeText = '';
    let hintText = '키가 없으면 기본 지도(OpenStreetMap 다크/라이트)로 계속 쓸 수 있어요.';

    if (key) {
      if (st === 'ok') {
        statusText = 'TMAP 연결됨'; badgeText = 'TMAP 연결됨'; badgeClass = 'is-tmap';
        noticeKind = 'ok'; noticeText = 'TMAP 지도가 연결돼 있어요. 실시간 교통정보 레이어·주변 카테고리 검색·자동차 경로 요약(거리/예상시간)을 쓸 수 있어요.';
        hintText = '키는 이 기기에만 저장돼요. 지도가 TMAP으로 바뀌었어요.';
      } else if (st === 'failed') {
        const code = mapState.tmapFailCode || mapState.tmapFailStage || 'unknown';
        const short = String(code).replace(/\(.*$/, '');
        statusText = `연결 실패 · ${code}`; badgeText = `기본 지도 · ${short}`; badgeClass = 'is-warn';
        noticeKind = 'warn';
        noticeText = `${tmapFailMessage()} 기본 지도로 계속 쓸 수 있고, 키가 유효하면 TMAP 검색·경로(REST)는 지도 SDK 실패와 별개로 동작해요.`;
        hintText = '키를 다시 확인해 저장하면 자동으로 TMAP 연결을 다시 시도해요. 아래 ‘TMAP REST 검색 테스트’로 검색 API를 따로 확인할 수 있어요.';
      } else {
        statusText = 'TMAP 연결 대기'; badgeText = 'TMAP 대기'; badgeClass = '';
        noticeKind = ''; noticeText = '';
        hintText = '저장된 AppKey가 있어요. ‘내비’ 탭을 열면 TMAP 지도 연결을 확인해요.';
      }
    }

    const map = { guideKeyStatus: statusText, modalKeyStatus: statusText, homeModeBadge: badgeText, navModeBadge: badgeText };
    Object.keys(map).forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = map[id];
      el.classList.toggle('is-tmap', badgeClass === 'is-tmap');
      el.classList.toggle('is-warn', badgeClass === 'is-warn');
    });
    const hint = $('#guideKeyHint');
    if (hint) hint.textContent = hintText;
    const notice = $('#guideKeyNotice');
    if (notice) {
      if (noticeKind) {
        notice.hidden = false;
        notice.className = `notice ${noticeKind}`;
        notice.textContent = noticeText;
      } else {
        notice.hidden = true;
        notice.textContent = '';
      }
    }
    updateTrafficBtn();
    updateTmapDiagLine();
    renderStats();
  }

  function updateTmapDiagLine() {
    const diag = $('#guideTmapDiag');
    if (!diag) return;
    if (!tmapKey()) {
      diag.textContent = 'TMAP 진단: 아직 AppKey가 없어 기본 지도만 쓰고 있어요.';
      return;
    }
    const label = TMAP_STAGE_LABEL[tmapDiag.stage] || tmapDiag.stage;
    const failStages = ['script_error', 'timeout', 'sub_script_error', 'sub_timeout', 'sdk_missing', 'map_create_error', 'render_failed'];
    const codeBit = failStages.indexOf(tmapDiag.stage) !== -1 ? ` [${(mapState.tmapFailStage === tmapDiag.stage && mapState.tmapFailCode) ? mapState.tmapFailCode : tmapDiag.stage}]` : '';
    const t = tmapDiag.at ? new Date(tmapDiag.at) : null;
    const when = t ? ` (${fmtClock24(t)}:${two(t.getSeconds())})` : '';
    diag.textContent = `TMAP 진단: ${label}${codeBit}${tmapDiag.detail ? ' · ' + tmapDiag.detail : ''}${when}`;
  }

  function syncKeyInputs() {
    const key = state.settings.tmapKey;
    const g = $('#guideKeyInput'); if (g) g.value = key;
    const m = $('#modalKeyInput'); if (m) m.value = key;
  }

  function saveTmapKey(raw) {
    const key = String(raw == null ? '' : raw).trim();
    if (key.length > 200) { showToast('AppKey가 너무 길어요. 다시 확인해 주세요.', { warn: true }); return false; }
    if (key === state.settings.tmapKey) {
      if (!key) { showToast('AppKey를 입력해 주세요.', { warn: true }); return false; }
      // 같은 키로 다시 저장 → TMAP 연결 재시도
      mapState.tmapStatus = 'pending';
      mapState.tmapFailStage = ''; mapState.tmapFailCode = ''; mapState.tmapFailDetail = '';
      tmapSdkLoading = null;
      try { delete window.Tmapv2; } catch (e) {}
      refreshModeUI();
      if (mapState.initialized) reinitMap();
      refreshMiniMap();
      showToast('TMAP 연결을 다시 시도할게요…');
      return true;
    }
    state.settings.tmapKey = key;
    if (!key) state.settings.traffic = false;
    saveState();
    syncKeyInputs();
    mapState.tmapFailStage = ''; mapState.tmapFailCode = ''; mapState.tmapFailDetail = '';
    if (!key) {
      mapState.tmapStatus = 'none';
      tmapSdkLoading = null;
    } else {
      mapState.tmapStatus = 'pending';
      tmapSdkLoading = null;
      try { delete window.Tmapv2; } catch (e) {}
    }
    refreshModeUI();
    refreshMiniMap();
    if (mapState.initialized) {
      reinitMap();
      showToast(key ? 'TMAP AppKey를 저장했어요. TMAP 지도로 다시 연결할게요…' : 'AppKey를 삭제했어요. 기본 지도로 전환할게요.');
    } else {
      showToast(key ? 'TMAP AppKey를 저장했어요. ‘내비’ 탭을 열면 TMAP 지도로 연결돼요.' : 'AppKey를 삭제했어요.');
    }
    return true;
  }

  /* ============================== 설정 모달 ============================== */

  function openSettingsModal() {
    const m = $('#modalKeyInput');
    if (m) m.value = state.settings.tmapKey;
    refreshModeUI();
    $('#settingsModal').hidden = false;
  }
  function closeSettingsModal() { $('#settingsModal').hidden = true; }

  function closeAllModals() {
    if (!$('#confirmModal').hidden) closeConfirm(false);
    if (!$('#favModal').hidden) closeFavModal();
    if (!$('#settingsModal').hidden) closeSettingsModal();
  }

  /* ============================== 백업 · 초기화 ============================== */

  function exportBackup() {
    const data = Object.assign({}, state, { app: 'pleos-pad', exportedAt: new Date().toISOString() });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const now = new Date();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pleos-pad-backup-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    showToast('백업 파일을 내려받았어요. 상담 메모·자주 가는 곳·설정이 모두 들어 있어요.');
  }

  async function importBackupFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') throw new Error('bad');
      const ok = await confirmDialog({ title: '백업 가져오기', message: '백업 파일의 내용으로 지금 데이터를 덮어쓸까요?\n지금 기기에 있는 상담 메모·자주 가는 곳·최근 목적지·앱 카드·설정이 바뀌어요.', okText: '덮어쓰기' });
      if (!ok) return;
      state = normalizeState(parsed);
      saveState();
      applyTheme();
      syncKeyInputs();
      renderAll();
      if (state.settings.tmapKey.trim()) { mapState.tmapStatus = 'pending'; try { delete window.Tmapv2; } catch (e) {} tmapSdkLoading = null; }
      else mapState.tmapStatus = 'none';
      refreshModeUI();
      refreshMiniMap();
      if (mapState.initialized) reinitMap();
      showToast('백업을 가져왔어요.');
    } catch (e) {
      showToast('백업 파일을 읽지 못했어요. 플레오스 패드에서 내보낸 JSON 파일인지 확인해 주세요.', { warn: true, ms: 3600 });
    }
  }

  async function resetAllData() {
    const ok = await confirmDialog({
      title: '전체 데이터 초기화',
      message: '상담 메모·자주 가는 곳·최근 목적지·앱 카드·TMAP AppKey가 모두 이 기기에서 지워져요.\n되돌릴 수 없어요. 계속할까요?',
      okText: '전체 초기화'
    });
    if (!ok) return;
    state = defaultState();
    saveState();
    try { localStorage.removeItem(LAST_POS_KEY); } catch (e) {}
    mapState.lastPos = null;
    geo.hasFix = false;
    updateGeoUI();
    applyTheme();
    syncKeyInputs();
    mapState.tmapStatus = 'none';
    try { delete window.Tmapv2; } catch (e) {}
    tmapSdkLoading = null;
    renderAll();
    refreshModeUI();
    refreshMiniMap();
    if (mapState.initialized) reinitMap();
    showToast('모든 데이터를 초기화했어요.');
  }

  /* ============================== 전체 렌더 ============================== */

  function renderAll() {
    applyTheme();
    syncKeyInputs();
    renderFavorites();
    renderMemos();
    renderApps();
    renderRecents();
    renderStats();
    renderDest();
    updateTrafficBtn();
    updateProviderUI();
    updateTtsUI();
    refreshModeUI();
  }

  /* ============================== 이벤트 연결 ============================== */

  function bindEvents() {
    // 탭 / 이동
    $$('.dock-btn').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
    document.addEventListener('click', (ev) => {
      const goto = ev.target.closest('[data-goto]');
      if (goto) {
        const tab = goto.dataset.goto;
        setTab(tab);
        if (goto.id === 'homeMemoAdd' || tab === 'memo') setTimeout(() => { const n = $('#memoName'); if (n) n.focus({ preventScroll: true }); }, 120);
        return;
      }
      const act = ev.target.closest('[data-action="locate"]');
      if (act) {
        setTab('nav');
        ensureMapReady();
        scheduleMapResize();
        setTimeout(() => locateUser(), 260);
      }
    });

    // 상단 상태바 버튼
    $('#themeToggle').addEventListener('click', toggleTheme);
    $('#fullscreenToggle').addEventListener('click', toggleFullscreen);
    $('#settingsBtn').addEventListener('click', openSettingsModal);
    document.addEventListener('fullscreenchange', updateFullscreenUI);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);

    // 모달 공통
    $('#settingsClose').addEventListener('click', closeSettingsModal);
    $('#settingsModal').addEventListener('click', (ev) => { if (ev.target === ev.currentTarget) closeSettingsModal(); });
    $('#modalKeySave').addEventListener('click', () => { if (saveTmapKey($('#modalKeyInput').value)) closeSettingsModal(); });
    $('#modalKeyInput').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); if (saveTmapKey($('#modalKeyInput').value)) closeSettingsModal(); } });
    $$('#modalThemeGroup .seg-btn').forEach((b) => b.addEventListener('click', () => {
      state.settings.theme = b.dataset.setTheme === 'light' ? 'light' : 'dark';
      saveState(); applyTheme();
    }));
    $('#modalGuideLink').addEventListener('click', () => {
      closeSettingsModal(); setTab('guide');
      setTimeout(() => { const c = $('.guide-key-card'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120);
    });
    $('#confirmOk').addEventListener('click', () => closeConfirm(true));
    $('#confirmCancel').addEventListener('click', () => closeConfirm(false));
    $('#confirmModal').addEventListener('click', (ev) => { if (ev.target === ev.currentTarget) closeConfirm(false); });

    // 자주 가는 곳 모달
    $('#favCancelBtn').addEventListener('click', closeFavModal);
    $('#favCancelX').addEventListener('click', closeFavModal);
    $('#favModal').addEventListener('click', (ev) => { if (ev.target === ev.currentTarget) closeFavModal(); });
    $('#favSaveBtn').addEventListener('click', saveFavFromModal);
    $('#favDeleteBtn').addEventListener('click', deleteFavFromModal);
    $('#favAddressInput').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveFavFromModal(); } });
    $('#favLabelInput').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); $('#favAddressInput').focus(); } });
    $('#favAddBtn').addEventListener('click', () => openFavModal(null));

    // 자주 가는 곳 · 최근 목적지 위임 클릭
    document.addEventListener('click', (ev) => {
      const go = ev.target.closest('[data-fav-go]');
      if (go) { favGo(go.dataset.favGo); return; }
      const ed = ev.target.closest('[data-fav-edit]');
      if (ed) { openFavModal(ed.dataset.favEdit); return; }
      const rg = ev.target.closest('[data-recent-go]');
      if (rg) { recentGo(rg.dataset.recentGo); return; }
      const rd = ev.target.closest('[data-recent-del]');
      if (rd) { deleteRecent(rd.dataset.recentDel); return; }
    });
    $('#recentClearBtn').addEventListener('click', clearRecents);

    // 메모
    $('#memoForm').addEventListener('submit', submitMemo);
    $('#memoCopyBtn').addEventListener('click', copyMemoText);
    $('#memoClearDoneBtn').addEventListener('click', clearDoneMemos);
    $('#memoClearAllBtn').addEventListener('click', clearAllMemos);
    $('#memoList').addEventListener('click', (ev) => {
      const t = ev.target.closest('[data-memo-toggle]');
      if (t) { toggleMemo(t.dataset.memoToggle); return; }
      const d = ev.target.closest('[data-memo-del]');
      if (d) { deleteMemo(d.dataset.memoDel); }
    });
    $('#memoText').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); submitMemo(); }
    });

    // 앱
    $('#appForm').addEventListener('submit', submitAppForm);
    $('#appCancelBtn').addEventListener('click', resetAppForm);
    $('#appsRestoreBtn').addEventListener('click', restoreDefaultApps);
    $('#appGrid').addEventListener('click', (ev) => {
      const ed = ev.target.closest('[data-app-edit]');
      if (ed) { ev.preventDefault(); startEditApp(ed.dataset.appEdit); return; }
      const del = ev.target.closest('[data-app-del]');
      if (del) { ev.preventDefault(); deleteApp(del.dataset.appDel); }
    });

    // 지도 검색
    $('#searchForm').addEventListener('submit', (ev) => { ev.preventDefault(); doSearch($('#destInput').value); });
    $('#destInput').addEventListener('input', () => {
      const v = $('#destInput').value;
      $('#searchClear').hidden = !v;
    });
    $('#searchClear').addEventListener('click', () => {
      $('#destInput').value = ''; $('#searchClear').hidden = true; hideSearchPanel(); $('#destInput').focus();
    });
    $('#searchResults').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-result-idx]');
      if (!btn) return;
      const idx = Number(btn.dataset.resultIdx);
      const place = searchResultsCache[idx];
      if (!place) return;
      selectDestination(place);
      hideSearchPanel();
      const input = $('#destInput');
      if (input) { input.value = place.name; $('#searchClear').hidden = false; }
      showToast(`‘${place.name}’을(를) 목적지로 정했어요.`);
    });

    // 주변 검색 칩
    $('#nearbyChips').addEventListener('click', (ev) => {
      const chip = ev.target.closest('[data-nearby]');
      if (chip) doNearby(chip.dataset.nearby);
    });

    // 길안내 — 기본 내비 앱 선택은 localStorage(state.settings.provider)에 영구 저장되어 다음 접속에도 그대로 선택됨
    $('#providerGroup').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-provider]');
      if (!b) return;
      const next = b.dataset.provider;
      if (!PROVIDERS[next]) return;
      const prev = state.settings.provider;
      state.settings.provider = next;
      saveState();
      updateProviderUI();
      if (prev !== next) showToast(`기본 길안내 앱을 ${withRo(PROVIDERS[next].name)} 저장했어요. 다음에도 한 번에 연결돼요.`);
    });
    $('#startNavBtn').addEventListener('click', launchGuidance);
    $('#destClear').addEventListener('click', () => { clearDestination(); showToast('목적지를 지웠어요.'); });

    // 지도 컨트롤
    $('#locateBtn').addEventListener('click', locateUser);
    $('#trafficBtn').addEventListener('click', toggleTraffic);

    // v2: 홈 미니 지도 컨트롤 · 라라 음성 버튼
    const miniLoc = $('#miniLocateBtn'); if (miniLoc) miniLoc.addEventListener('click', () => locateUser());
    const miniExp = $('#miniExpandBtn'); if (miniExp) miniExp.addEventListener('click', expandFromMini);
    // v2.1: 작은 지도 안 길안내 바 — ‘안내 종료’ / ‘티맵 앱 열기’(외부 앱은 이 버튼으로만)
    const miniEnd = $('#miniEndBtn'); if (miniEnd) miniEnd.addEventListener('click', () => endGuidance());
    const miniOpen = $('#miniOpenAppBtn'); if (miniOpen) miniOpen.addEventListener('click', openExternalNav);
    const navEnd = $('#navEndBtn'); if (navEnd) navEnd.addEventListener('click', () => endGuidance());
    const navOpen = $('#navOpenAppBtn'); if (navOpen) navOpen.addEventListener('click', openExternalNav);
    $$('[data-voice]').forEach((b) => b.addEventListener('click', () => startVoice(b.dataset.voice)));
    const hudCancel = $('#voiceHudCancel'); if (hudCancel) hudCancel.addEventListener('click', cancelVoice);

    // v2: 큰 원터치 버튼 (홈 = data-quick-nav, 내비 = data-quick · data-nearby)
    document.addEventListener('click', (ev) => {
      const q = ev.target.closest('[data-quick]');
      if (q) { if (q.dataset.quick === 'dealer') quickDealer(); return; }
      const qn = ev.target.closest('[data-quick-nav]');
      if (qn) {
        const k = qn.dataset.quickNav;
        if (k === 'dealer') quickDealer(); else quickNearby(k);
      }
    });

    // v2: 라라 음성 안내(TTS) 토글 — 설정 모달 · 안내 탭
    $$('[data-tts-toggle]').forEach((sw) => sw.addEventListener('click', () => setTts(sw.getAttribute('aria-checked') !== 'true', { announce: true })));
    const ttsTest = $('#guideTtsTest');
    if (ttsTest) ttsTest.addEventListener('click', () => {
      if (!ttsSupported()) { showToast('이 브라우저는 음성 합성(TTS)을 지원하지 않아요.', { warn: true }); return; }
      if (state.settings.tts === false) { showToast('라라 음성 안내가 꺼져 있어요. 스위치를 켜고 눌러 주세요.', { warn: true }); return; }
      speak('안녕하세요, 라라입니다. 어등대리점으로 길안내를 준비합니다.');
    });
    const restTest = $('#guideRestTest'); if (restTest) restTest.addEventListener('click', testTmapRest);

    // 속도계
    $('#speedToggle').addEventListener('click', toggleSpeedo);

    // 안내 탭 — 키 설정
    $('#guideKeyForm').addEventListener('submit', (ev) => { ev.preventDefault(); saveTmapKey($('#guideKeyInput').value); });
    $('#guideKeyDelete').addEventListener('click', () => {
      if (!state.settings.tmapKey) { showToast('저장된 AppKey가 없어요.'); return; }
      saveTmapKey('');
    });

    // 백업 · 초기화
    $('#backupBtn').addEventListener('click', exportBackup);
    $('#importBtn').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0];
      importBackupFile(f).finally(() => { ev.target.value = ''; });
    });
    $('#resetAllBtn').addEventListener('click', resetAllData);

    // 키보드
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { if (voice.listening) cancelVoice(); closeAllModals(); }
    });

    // 창 크기 변경
    window.addEventListener('resize', () => { scheduleMapResize(); scheduleMiniResize(); });
    window.addEventListener('orientationchange', () => setTimeout(scheduleMapResize, 250));
    // v2.2: 지도(홈 미니·내비 모두)를 손으로 끌었을 때만 자동 따라가기 해제
    bindMapDragGuard();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.settings.traffic && mapState.initialized) scheduleTrafficRefresh(800);
    });
  }

  /* ============================== 서비스워커 ============================== */

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (!(location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  /* ============================== 시작 ============================== */

  function init() {
    // v2.1: 마지막 GPS 좌표가 저장돼 있으면 새 GPS가 잡히기 전에도 그 위치를 먼저 보여 준다
    const storedPos = loadStoredPos();
    if (storedPos) mapState.lastPos = storedPos;
    applyTheme();
    tickClock();
    setInterval(tickClock, 1000);
    updateOnline();
    initBattery();
    updateFullscreenUI();

    mapState.tmapStatus = state.settings.tmapKey.trim() ? 'pending' : 'none';
    speedo.on = false;

    // 기본 진입: 홈. 내비는 탭을 열 때 지도 초기화 (숨긴 상태에서 TMAP 지도가 0크기로 그려지는 것 방지)
    renderAll();
    setTab('home');
    bindEvents();
    updateGeoUI();
    initGeo(); // v2.1: 첫 로드 자동 GPS 내 위치 (권한 거부/미지원이면 조용히 기본 위치로)
    registerServiceWorker();
  }

  // 진단용(주소에 ?debug=1 을 붙였을 때만 노출) — 일반 사용 중에는 아무것도 노출하지 않음
  if (/[?&]debug=1/.test(location.search)) {
    try {
      window.__pleos = {
        version: APP_VERSION, loadTmapSdk, ensureTmapSdk, initMiniMap, initMap, tryTmap, doSearch, doNearby, handleVoiceCommand, speak,
        locateUser, startGeoTracking, computeRoute, launchGuidance, endGuidance, openExternalNav,
        recenterMainTo, recenterMiniTo, tidyTmapOverlays,
        get state() { return state; }, get mapState() { return mapState; }, get miniState() { return miniState; },
        get geo() { return geo; }, get autoFollow() { return geo.follow; }, get guidance() { return guidance; }, get currentDest() { return currentDest; }, tmapDiag
      };
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
