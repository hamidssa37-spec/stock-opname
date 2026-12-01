
'use strict';

/* =====================================================
   STOCK OPNAME
   SUPABASE CONFIGURATION
===================================================== */

const SUPABASE_URL = 'https://flccciimebofyfpgdowo.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_YxgLzyT1EEzNSGIVt7qr0g_s7aXAGOq';

const CREATE_USER_FUNCTION = 'super-responder';
const INTERNAL_EMAIL_DOMAIN = 'stockopname.invalid';

const sb = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  {
    auth: {
      storage: window.sessionStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  }
);

let session = null;
let profile = null;
let items = [];
let counts = [];
let systemQty = {};
let rackSummaryData = [];
let members = {};
let users = [];

let foundItems = [];
let foundMembers = {};

let realtimeChannel = null;

const $ = id => document.getElementById(id);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

const isAdmin = () => profile?.role === 'admin';

const num = n => Number(n || 0).toLocaleString('id-ID', {
  maximumFractionDigits: 2
});

function toast(msg) {
  const el = $('toast');

  if (!el) {
    console.log(msg);
    return;
  }

  el.textContent = msg;
  el.classList.add('show');

  setTimeout(() => {
    el.classList.remove('show');
  }, 2600);
}

function showMessage(id, message, isError = false) {
  const el = $(id);

  if (!el) return;

  el.textContent = message;
  el.style.color = isError ? '#c33b46' : '';
}

/* =====================================================
   COUNT HISTORY HELPERS
===================================================== */

/*
  Urutan hasil counting:
  1. counted_at paling baru.
  2. Jika sama, gunakan created_at.
  3. Jika masih sama, gunakan ID sebagai pembeda.

  Dengan demikian, hasil Recount terbaru selalu
  menjadi hasil final.
*/

function countTimestamp(c) {
  const value = c?.counted_at || c?.created_at || 0;
  const timestamp = new Date(value).getTime();

  return Number.isFinite(timestamp) ? timestamp : 0;
}

function sortCountsLatestFirst(list) {
  return [...list].sort((a, b) => {
    const timeDifference = countTimestamp(b) - countTimestamp(a);

    if (timeDifference !== 0) {
      return timeDifference;
    }

    return String(b.id || '').localeCompare(String(a.id || ''));
  });
}

function getCountsForItem(itemId) {
  return counts.filter(c => c.item_id === itemId);
}

/*
  RIWAYAT COUNTING ANGGOTA

  QTY COUNT #1 = counting pertama.
  QTY COUNT #2 = counting kedua / Recount pertama.
  FINAL QTY    = counting terbaru.

  Jika terjadi Recount berkali-kali:
  seluruh riwayat tetap disimpan.
  FINAL QTY selalu mengambil data terbaru.
*/

function getMemberCountHistory(itemId) {
  if (!session?.user?.id) return [];

  return counts
    .filter(c =>
      c.item_id === itemId &&
      c.member_id === session.user.id
    )
    .sort((a, b) => {
      const timeDifference =
        countTimestamp(a) - countTimestamp(b);

      if (timeDifference !== 0) {
        return timeDifference;
      }

      return String(a.id || '').localeCompare(
        String(b.id || '')
      );
    });
}

function getMemberCountDisplay(itemId) {
  const history = getMemberCountHistory(itemId);

  return {
    first: history.length >= 1
      ? history[0]
      : null,

    second: history.length >= 2
      ? history[1]
      : null,

    latest: history.length
      ? history[history.length - 1]
      : null,

    total: history.length
  };
}

/*
  Mengambil hasil terakhir:
  - Anggota: hasil terakhir milik anggota yang login.
  - Admin: hasil terakhir dari seluruh anggota untuk SKU tersebut.
*/

function getLatestCount(itemId) {
  let list = getCountsForItem(itemId);

  if (!isAdmin()) {
    list = list.filter(c =>
      c.member_id === session?.user?.id
    );
  }

  if (!list.length) return null;

  return sortCountsLatestFirst(list)[0];
}

/*
  Mengambil satu hasil terbaru untuk setiap SKU.
  Digunakan oleh Dashboard, Verification, dan Export.
*/

function getLatestCountsPerItem(source = counts) {
  const latestByItem = {};

  source.forEach(c => {
    const existing = latestByItem[c.item_id];

    if (
      !existing ||
      countTimestamp(c) > countTimestamp(existing) ||
      (
        countTimestamp(c) === countTimestamp(existing) &&
        String(c.id || '').localeCompare(String(existing.id || '')) > 0
      )
    ) {
      latestByItem[c.item_id] = c;
    }
  });

  return Object.values(latestByItem);
}

/* =====================================================
   STATUS COUNTING & VERIFICATION
===================================================== */

function statusOf(item) {
  const c = getLatestCount(item.id);

  if (!c) return 'not_counted';

  if (c.status === 'approved') return 'approved';
  if (c.status === 'recount') return 'recount';

  if (c.status === 'under_verification') {
    return 'under_verification';
  }

  if (isAdmin() && systemQty[item.id] !== undefined) {
    const valid =
      Number(c.qty_count) === Number(systemQty[item.id]);

    return valid ? 'valid' : 'not_valid';
  }

  return c.status || 'submitted';
}

function getVerificationStatus(c, item) {
  if (!c || !item) return 'submitted';

  if ([
    'approved',
    'recount',
    'under_verification'
  ].includes(c.status)) {
    return c.status;
  }

  const sys = Number(systemQty[item.id] ?? 0);
  const qty = Number(c.qty_count);

  return qty === sys ? 'valid' : 'not_valid';
}

function statusLabel(s) {
  return ({
    not_counted: 'Not Counted',
    submitted: 'Submitted',
    valid: 'Valid',
    not_valid: 'Not Valid',
    under_verification: 'Under Verification',
    approved: 'Approved',
    recount: 'Recount'
  })[s] || s;
}

function badge(s) {
  return `<span class="badge ${esc(s)}">${esc(statusLabel(s))}</span>`;
}

function localDateTime(value) {
  if (!value) return '';

  return new Date(value).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour12: false
  }) + ' WIB';
}

/* =====================================================
   GENERAL PAGINATION
===================================================== */

async function loadAllRows(buildQuery, pageSize = 1000) {
  let result = [];
  let from = 0;

  while (true) {
    const { data, error } = await buildQuery()
      .range(from, from + pageSize - 1);

    if (error) throw error;

    const batch = data || [];

    result = result.concat(batch);

    if (batch.length < pageSize) break;

    from += pageSize;
  }

  return result;
}

/* =====================================================
   LOGIN & SESSION
===================================================== */

function identityToEmail(identity) {
  const value = String(identity || '').trim();

  if (value.includes('@')) return value;

  return `${value}@${INTERNAL_EMAIL_DOMAIN}`;
}

async function login() {
  const identity = $('email')?.value.trim() || '';
  const password = $('password')?.value || '';

  if (!identity || !password) {
    showMessage(
      'loginMsg',
      'Masukkan USER NAME/email dan password.',
      true
    );
    return;
  }

  const btn = $('loginBtn');

  try {
    if (btn) btn.disabled = true;

    showMessage('loginMsg', 'Sedang masuk...');

    const { data, error } = await sb.auth.signInWithPassword({
      email: identityToEmail(identity),
      password
    });

    if (error) throw error;

    session = data.session;

    await boot();

    showMessage('loginMsg', '');

  } catch (e) {
    console.error('Login error:', e);
    showMessage('loginMsg', e.message || 'Login gagal.', true);

  } finally {
    if (btn) btn.disabled = false;
  }
}

async function boot() {
  const {
    data: { session: currentSession },
    error: sessionError
  } = await sb.auth.getSession();

  if (sessionError) throw sessionError;

  session = currentSession;

  if (!session?.user?.id) {
    profile = null;

    $('loginView')?.classList.remove('hidden');
    $('appView')?.classList.add('hidden');

    return;
  }

  const {
    data: { user },
    error: authError
  } = await sb.auth.getUser();

  if (authError) throw authError;

  if (!user?.id) {
    session = null;
    profile = null;

    $('loginView')?.classList.remove('hidden');
    $('appView')?.classList.add('hidden');

    return;
  }

  const { data: p, error: profileError } = await sb
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single();

  if (profileError) throw profileError;

  profile = p;

  $('loginView')?.classList.add('hidden');
  $('appView')?.classList.remove('hidden');

  if ($('userLabel')) {
    $('userLabel').textContent =
      profile.full_name ||
      profile.username ||
      user.email ||
      'User';
  }

  if ($('roleLabel')) {
    $('roleLabel').textContent =
      profile.role === 'admin' ? 'ADMIN' : 'ANGGOTA';
  }

  document.querySelectorAll('.admin-only').forEach(el => {
    el.classList.toggle('hidden', !isAdmin());
  });

  document.querySelectorAll('.member-only').forEach(el => {
    el.classList.toggle('hidden', isAdmin());
  });

  await refresh();

  subscribe();

  if (isAdmin()) {
    await loadUsers();
    showPage('dashboard');
  } else {
    showPage('work');
  }
}

/* =====================================================
   REFRESH ALL DATA
===================================================== */

async function refresh() {
  await Promise.all([
    loadItems(),
    loadCounts(),
    loadFoundItems()
  ]);

  // LOAD MASTER SKU SETIAP REFRESH / LOGIN
  try {
    await loadSkuMaster();
  } catch (e) {
    console.error('Load Master SKU error:', e);
    toast('Gagal memuat Master SKU: ' + e.message);
  }

  if (isAdmin()) {
    await loadSystem();
  } else {
    systemQty = {};
    members = {};
  }

  renderAll();

  // Perbarui daftar Master SKU jika tabel tersedia
  renderMasterSkuList();
}

/* =====================================================
   LOAD DATABASE
===================================================== */

async function loadItems() {
  items = await loadAllRows(() =>
    sb.from('stock_items')
      .select('*')
      .order('location')
      .order('part_no')
  );
}

async function loadCounts() {
  if (!session?.user?.id) {
    counts = [];
    return;
  }

  counts = await loadAllRows(() => {
    let q = sb.from('stock_counts')
      .select('*')
      .order('counted_at', { ascending: true });

    if (!isAdmin()) {
      q = q.eq('member_id', session.user.id);
    }

    return q;
  });
}

/* =====================================================
   LOAD ACCES / BARANG TEMUAN
===================================================== */

async function loadFoundItems() {
  if (!session?.user?.id) {
    foundItems = [];
    foundMembers = {};
    return;
  }

  foundItems = await loadAllRows(() =>
    sb.from('stock_found_items')
      .select('*')
      .order('created_at', { ascending: false })
  );

  foundMembers = {};

  const memberIds = [
    ...new Set(
      foundItems
        .map(x => x.member_id)
        .filter(Boolean)
    )
  ];

  if (!memberIds.length) return;

  if (!isAdmin()) {
    foundMembers[session.user.id] =
      profile?.full_name ||
      profile?.username ||
      'Anggota';

    return;
  }

  for (let i = 0; i < memberIds.length; i += 500) {
    const batchIds = memberIds.slice(i, i + 500);

    const { data, error } = await sb
      .from('profiles')
      .select('id,full_name,username')
      .in('id', batchIds);

    if (error) throw error;

    (data || []).forEach(x => {
      foundMembers[x.id] =
        x.full_name ||
        x.username ||
        x.id.slice(0, 8);
    });
  }
}

async function loadSystem() {
  const data = await loadAllRows(() =>
    sb.from('stock_system_qty')
      .select('item_id,qty_system')
      .order('item_id')
  );

  systemQty = Object.fromEntries(
    data.map(x => [
      x.item_id,
      Number(x.qty_system)
    ])
  );

  const ids = [
    ...new Set(counts.map(x => x.member_id).filter(Boolean))
  ];

  members = {};

  if (!ids.length) return;

  for (let i = 0; i < ids.length; i += 500) {
    const batchIds = ids.slice(i, i + 500);

    const { data: memberData, error } = await sb
      .from('profiles')
      .select('id,full_name,username')
      .in('id', batchIds);

    if (error) throw error;

    (memberData || []).forEach(x => {
      members[x.id] =
        x.full_name ||
        x.username ||
        x.id.slice(0, 8);
    });
  }
}

/* =====================================================
   FILTER & RENDER
===================================================== */

function fillSelect(id, key) {
  const el = $(id);

  if (!el) return;

  const old = el.value;

  const vals = [
    ...new Set(
      items
        .map(x => String(x[key] ?? '').trim())
        .filter(Boolean)
    )
  ].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );

  el.innerHTML =
    '<option value="">All ' +
    key[0].toUpperCase() +
    key.slice(1) +
    '</option>' +
    vals.map(v =>
      `<option value="${esc(v)}">${esc(v)}</option>`
    ).join('');

  if (vals.includes(old)) {
    el.value = old;
  }
}

function renderAll() {
  ['fBank', 'dashBank'].forEach(x => fillSelect(x, 'bank'));
  ['fBay'].forEach(x => fillSelect(x, 'bay'));
  ['fLevel', 'dashLevel'].forEach(x => fillSelect(x, 'level'));

  renderDashboard();
  renderWork();
  renderFoundItems();

  if (isAdmin()) {
    renderVerification();
  }
}


/* =====================================================
   DASHBOARD
===================================================== */

function renderDashboard() {
  const total = items.length;

  const countedItems = items.filter(i =>
    getLatestCount(i.id)
  );

  const counted = countedItems.length;

  let valid = 0;
  let verify = 0;

  items.forEach(i => {
    const s = statusOf(i);

    if (s === 'valid' || s === 'approved') {
      valid++;
    }

    if ([
      'not_valid',
      'recount',
      'under_verification'
    ].includes(s)) {
      verify++;
    }
  });

  const countedPct = total
    ? Math.round(counted / total * 100)
    : 0;

  const validPct = total
    ? Math.round(valid / total * 100)
    : 0;

  const verifyPct = total
    ? Math.round(verify / total * 100)
    : 0;

  if ($('totalSku')) {
    $('totalSku').textContent = num(total);
  }

  if ($('countedSku')) {
    $('countedSku').textContent =
      `${num(counted)} (${countedPct}%)`;
  }

  if ($('validSku')) {
    $('validSku').textContent =
      `${num(valid)} (${validPct}%)`;
  }

  if ($('verifySku')) {
    $('verifySku').textContent =
      `${num(verify)} (${verifyPct}%)`;
  }

  if ($('progressText')) {
    $('progressText').textContent = countedPct + '%';
  }

  if ($('progressBar')) {
    $('progressBar').style.width = countedPct + '%';
  }

  /* ==========================================
     PROGRESS PER RACK / LOCATION
  ========================================== */

  const racks = {};

  items.forEach(item => {
    const rack = String(item.location || '-').trim() || '-';

    if (!racks[rack]) {
      racks[rack] = {
        total: 0,
        counted: 0
      };
    }

    racks[rack].total++;

    if (getLatestCount(item.id)) {
      racks[rack].counted++;
    }
  });

  const rackList = Object.entries(racks).map(([name, data]) => ({
    name,
    total: data.total,
    counted: data.counted,
    progress: data.total
      ? Math.round(data.counted / data.total * 100)
      : 0
  }));

  const totalRacks = rackList.length;

  const completedRacks = rackList.filter(r =>
    r.counted === r.total && r.total > 0
  ).length;

  const inProgressRacks = rackList.filter(r =>
    r.counted > 0 && r.counted < r.total
  ).length;

  const notStartedRacks = rackList.filter(r =>
    r.counted === 0
  ).length;

  const totalRackSku = rackList.reduce(
    (sum, r) => sum + r.total,
    0
  );

  const totalRackCounted = rackList.reduce(
    (sum, r) => sum + r.counted,
    0
  );

  const rackProgress = totalRackSku
    ? Math.round(totalRackCounted / totalRackSku * 100)
    : 0;

  window.stockRackDetails = rackList;

  let rackPanel =
    $('rackProgressPanel') ||
    $('rackRows')?.closest('.panel');

  if (rackPanel) {
    rackPanel.id = 'rackProgressPanel';

    rackPanel.innerHTML = `
      <div class="panel-head">
        <div>
          <h3>Progress per Rack / Location</h3>
          <p>Ringkasan hasil counting seluruh rack.</p>
        </div>
      </div>

      <div class="stats">
        <div class="stat">
          <span>Total Rack</span>
          <strong>${num(totalRacks)}</strong>
          <small>Rack terdaftar</small>
        </div>

        <div class="stat">
          <span>Rack Selesai</span>
          <strong>${num(completedRacks)}</strong>
          <small>100% counting</small>
        </div>

        <div class="stat">
          <span>Dalam Proses</span>
          <strong>${num(inProgressRacks)}</strong>
          <small>Sudah mulai dihitung</small>
        </div>

        <div class="stat">
          <span>Belum Dihitung</span>
          <strong>${num(notStartedRacks)}</strong>
          <small>Belum ada counting</small>
        </div>
      </div>

      <div class="panel" style="margin-top:16px; padding:16px;">
        <div class="panel-head">
          <div>
            <h3>Overall Rack Progress</h3>
            <p>
              ${num(totalRackCounted)} dari ${num(totalRackSku)}
              SKU sudah dihitung.
            </p>
          </div>

          <strong style="font-size:24px;">
            ${rackProgress}%
          </strong>
        </div>

        <div class="progress">
          <i style="width:${rackProgress}%"></i>
        </div>
      </div>

      <div style="margin-top:16px;">
        <button
          type="button"
          id="toggleRackDetailsBtn"
          class="action"
          onclick="toggleRackDetails()">
          + Lihat Detail Rack (${num(totalRacks)})
        </button>

        <div
          id="rackDetailsContainer"
          class="hidden"
          style="margin-top:16px;">

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rack / Location</th>
                  <th>Total SKU</th>
                  <th>Counted</th>
                  <th>Progress</th>
                  <th>Status</th>
                </tr>
              </thead>

              <tbody id="rackRows"></tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  /* ==========================================
     QTY SYSTEM VS QTY COUNT
     MENGGUNAKAN HASIL TERBARU PER SKU
  ========================================== */

  if (isAdmin()) {
    const sys = Object.values(systemQty)
      .reduce((a, b) => a + Number(b || 0), 0);

    let cnt = 0;

    items.forEach(i => {
      const c = getLatestCount(i.id);

      if (c) {
        cnt += Number(c.qty_count || 0);
      }
    });

    const variance = cnt - sys;
    const varianceColor = variance === 0 ? '#16845b' : '#c33b46';
    const varianceSign = variance > 0 ? '+' : '';

    let qtyPanel =
      $('qtyComparisonPanel') ||
      $('systemTotal')?.closest('.panel') ||
      $('countTotal')?.closest('.panel') ||
      $('varianceTotal')?.closest('.panel');

    if (qtyPanel) {
      qtyPanel.id = 'qtyComparisonPanel';

      qtyPanel.innerHTML = `
        <div class="panel-head">
          <div>
            <h3>Qty System vs Qty Count</h3>
            <p>
              Perbandingan total stok sistem dengan hasil counting terbaru.
            </p>
          </div>
        </div>

        <div class="stats">
          <div class="stat">
            <span>Total Qty System</span>
            <strong id="systemTotal">${num(sys)}</strong>
            <small>Jumlah stok berdasarkan sistem</small>
          </div>

          <div class="stat">
            <span>Total Qty Count</span>
            <strong id="countTotal">${num(cnt)}</strong>
            <small>Hasil counting terbaru per SKU</small>
          </div>

          <div class="stat">
            <span>Total Variance</span>
            <strong
              id="varianceTotal"
              style="color:${varianceColor};">
              ${varianceSign}${num(variance)}
            </strong>
            <small>
              ${variance === 0
                ? 'Qty System dan Qty Count sesuai'
                : variance > 0
                  ? 'Qty Count lebih besar dari Qty System'
                  : 'Qty Count lebih kecil dari Qty System'
              }
            </small>
          </div>
        </div>
      `;
    }
  }

  /* ==========================================
     FILTER BANK DAN LEVEL
  ========================================== */

  const bank = $('dashBank')?.value || '';
  const level = $('dashLevel')?.value || '';

  const list = items.filter(i =>
    (!bank || i.bank === bank) &&
    (!level || i.level === level)
  );

  /* ==========================================
     PROGRESS PER SKU
     MENGIKUTI FILTER BANK DAN LEVEL
  ========================================== */

  const skuTotal = list.length;

  const skuCounted = list.filter(i =>
    getLatestCount(i.id)
  ).length;

  const skuPending = skuTotal - skuCounted;

  const skuCompleted = skuTotal > 0 && skuCounted === skuTotal
    ? skuTotal
    : 0;

  const skuInProgress = skuCounted > 0 && skuCounted < skuTotal
    ? 1
    : 0;

  const skuNotStarted = skuCounted === 0
    ? 1
    : 0;

  const skuProgress = skuTotal
    ? Math.round(skuCounted / skuTotal * 100)
    : 0;

  if ($('skuProgressTotal')) {
    $('skuProgressTotal').textContent = num(skuTotal);
  }

  if ($('skuProgressDone')) {
    $('skuProgressDone').textContent = num(skuCompleted);
  }

  if ($('skuProgressProcess')) {
    $('skuProgressProcess').textContent = num(skuInProgress);
  }

  if ($('skuProgressPending')) {
    $('skuProgressPending').textContent = num(skuNotStarted);
  }

  if ($('skuProgressDescription')) {
    $('skuProgressDescription').textContent =
      `${num(skuCounted)} dari ${num(skuTotal)} SKU sudah dihitung.`;
  }

  if ($('skuProgressPercent')) {
    $('skuProgressPercent').textContent = skuProgress + '%';
  }

  if ($('skuProgressBar')) {
    $('skuProgressBar').style.width = skuProgress + '%';
  }

  const skuDetailButton = $('toggleSkuDetail');

  if (skuDetailButton) {
    skuDetailButton.dataset.count = String(skuTotal);

    const detailPanel = $('skuDetailPanel');
    const isHidden = detailPanel
      ? detailPanel.classList.contains('hidden')
      : true;

    skuDetailButton.textContent = isHidden
      ? `+ Lihat Detail SKU (${num(skuTotal)})`
      : '− Tutup Detail SKU';
  }

  /* ==========================================
     DETAIL TABLE PROGRESS PER SKU
  ========================================== */

  if ($('dashboardRows')) {
    $('dashboardRows').innerHTML =
      list.map(i => {
        const s = statusOf(i);

        return `
          <tr>
            <td>${esc(i.location)}</td>
            <td><b>${esc(i.part_no)}</b></td>
            <td>${esc(i.description)}</td>
            <td>${esc(i.bank)}</td>
            <td>${esc(i.bay)}</td>
            <td>${esc(i.level)}</td>
            <td>${badge(s)}</td>
          </tr>
        `;
      }).join('') ||
      '<tr><td colspan="7">Tidak ada data</td></tr>';
  }
}


/* =====================================================
   TOGGLE DETAIL PROGRESS SKU
===================================================== */


function toggleRackDetails() {
  const container = $('rackDetailsContainer');
  const button = $('toggleRackDetailsBtn');

  if (!container || !button) {
    console.error('Elemen Detail Rack tidak ditemukan.');
    return;
  }

  const isHidden = container.classList.contains('hidden');

  if (isHidden) {
    const racks = window.stockRackDetails || [];
    const rows = $('rackRows');

    if (rows) {
      rows.innerHTML = racks.map(r => {
        let status = 'Belum Dihitung';
        let statusClass = 'not_counted';

        if (r.counted === r.total && r.total > 0) {
          status = 'Selesai';
          statusClass = 'approved';
        } else if (r.counted > 0) {
          status = 'Dalam Proses';
          statusClass = 'submitted';
        }

        return `
          <tr>
            <td><b>${esc(r.name)}</b></td>
            <td>${num(r.total)}</td>
            <td>${num(r.counted)}</td>
            <td>${r.progress}%</td>
            <td>
              <span class="badge ${statusClass}">
                ${status}
              </span>
            </td>
          </tr>
        `;
      }).join('') ||
      '<tr><td colspan="5">Belum ada data rack.</td></tr>';
    }

    container.classList.remove('hidden');
    button.textContent = '− Tutup Detail Rack';

  } else {
    container.classList.add('hidden');

    button.textContent =
      `+ Lihat Detail Rack (${num((window.stockRackDetails || []).length)})`;
  }
}

window.toggleRackDetails = toggleRackDetails;



/* =====================================================
   DATA COUNTING - RENDER
   ADMIN: TAMPILAN LAMA
   ANGGOTA: COUNT #1, COUNT #2, FINAL QTY
===================================================== */

function renderWork() {
  const rows = $('workRows');

  if (!rows) return;

  const bank = $('fBank')?.value || '';
  const bay = $('fBay')?.value || '';
  const level = $('fLevel')?.value || '';
  const rack = ($('fRack')?.value || '').trim().toLowerCase();
  const sku = ($('fSku')?.value || '').trim().toLowerCase();
  const filterStatus = $('fStatus')?.value || '';

  const list = items.filter(item => {
    const status = statusOf(item);

    const matchBank =
      !bank || item.bank === bank;

    const matchBay =
      !bay || item.bay === bay;

    const matchLevel =
      !level || item.level === level;

    const matchRack =
      !rack ||
      String(item.location || '').toLowerCase().includes(rack);

    const matchSku =
      !sku ||
      String(item.part_no || '').toLowerCase().includes(sku) ||
      String(item.description || '').toLowerCase().includes(sku);

    const matchStatus =
      !filterStatus || status === filterStatus;

    return (
      matchBank &&
      matchBay &&
      matchLevel &&
      matchRack &&
      matchSku &&
      matchStatus
    );
  });

  /*
    HEADER TABEL DIATUR OTOMATIS

    Admin tetap menggunakan satu kolom Qty Count.
    Anggota menggunakan tiga kolom hasil counting.
  */

  const table = rows.closest('table');
  const thead = table?.querySelector('thead');

  if (thead) {
    if (isAdmin()) {
      thead.innerHTML = `
        <tr>
          <th>Location</th>
          <th>SKU / Part Number</th>
          <th>Description</th>
          <th>Bank</th>
          <th>Bay</th>
          <th>Level</th>
          <th>Qty System</th>
          <th>Qty Count</th>
          <th>Status</th>
          <th>Action</th>
        </tr>
      `;
    } else {
      thead.innerHTML = `
        <tr>
          <th>Location</th>
          <th>SKU / Part Number</th>
          <th>Description</th>
          <th>Bank</th>
          <th>Bay</th>
          <th>Level</th>
          <th>Qty Count #1</th>
          <th>Qty Count #2</th>
          <th>Final Qty</th>
          <th>Status</th>
          <th>Action</th>
        </tr>
      `;
    }
  }

  rows.innerHTML = list.map(item => {
    const count = getLatestCount(item.id);
    const status = statusOf(item);

    const actionText = count
      ? 'Edit Count'
      : 'Input Count';

    /* ==========================================
       TAMPILAN ADMIN
       TETAP SATU KOLOM QTY COUNT
    ========================================== */

    if (isAdmin()) {
      const qtySystem = num(systemQty[item.id] ?? 0);

      const qtyCount = count
        ? num(count.qty_count)
        : '-';

      return `
        <tr>
          <td>${esc(item.location)}</td>
          <td><b>${esc(item.part_no)}</b></td>
          <td>${esc(item.description)}</td>
          <td>${esc(item.bank)}</td>
          <td>${esc(item.bay)}</td>
          <td>${esc(item.level)}</td>

          <td>${qtySystem}</td>
          <td>${qtyCount}</td>

          <td>${badge(status)}</td>

          <td>
            <button
              type="button"
              class="action"
              onclick="openCount('${esc(item.id)}')">
              ${actionText}
            </button>
          </td>
        </tr>
      `;
    }

    /* ==========================================
       TAMPILAN ANGGOTA
       COUNT #1, COUNT #2, FINAL QTY
    ========================================== */

    const history = getMemberCountDisplay(item.id);

    const qtyCount1 = history.first
      ? num(history.first.qty_count)
      : '-';

    const qtyCount2 = history.second
      ? num(history.second.qty_count)
      : '-';

    const finalQty = history.latest
      ? num(history.latest.qty_count)
      : '-';

    return `
      <tr>
        <td>${esc(item.location)}</td>
        <td><b>${esc(item.part_no)}</b></td>
        <td>${esc(item.description)}</td>
        <td>${esc(item.bank)}</td>
        <td>${esc(item.bay)}</td>
        <td>${esc(item.level)}</td>

        <td>${qtyCount1}</td>
        <td>${qtyCount2}</td>

        <td>
          <strong>${finalQty}</strong>
        </td>

        <td>${badge(status)}</td>

        <td>
          <button
            type="button"
            class="action"
            onclick="openCount('${esc(item.id)}')">
            ${actionText}
          </button>
        </td>
      </tr>
    `;
  }).join('') || `
    <tr>
      <td colspan="${isAdmin() ? 10 : 11}">
        Tidak ada data counting.
      </td>
    </tr>
  `;
}



/* =====================================================
   ACCES / BARANG TEMUAN
===================================================== */

function renderFoundItems() {
  const rows = $('foundRows');
  if (!rows) return;

  rows.innerHTML = foundItems.map(item => {
    const description = getSkuMasterDescription(item.sku) || '-';

    const waktuInput = item.created_at
      ? new Date(item.created_at).toLocaleString('id-ID', {
          timeZone: 'Asia/Jakarta',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        }) + ' WIB'
      : '-';

    return `
      <tr>
        <td><b>${esc(item.sku)}</b></td>
        <td>${esc(description)}</td>
        <td>${esc(item.location)}</td>
        <td>${num(item.qty)}</td>
        <td>${esc(item.note || '-')}</td>
        ${isAdmin()
          ? `<td>${esc(foundMembers[item.member_id] || 'Anggota')}</td>`
          : ''
        }
        <td>${esc(waktuInput)}</td>
        ${isAdmin()
          ? `
            <td>
              <button
                type="button"
                class="danger"
                onclick="deleteFoundItem('${item.id}')">
                Hapus
              </button>
            </td>
          `
          : ''
        }
      </tr>
    `;
  }).join('') || `
    <tr>
      <td colspan="${isAdmin() ? 8 : 6}">
        Belum ada data barang temuan.
      </td>
    </tr>
  `;
}


/* =====================================================
   HAPUS ACCES / BARANG TEMUAN - ADMIN
===================================================== */

async function deleteFoundItem(id) {
  if (!isAdmin()) {
    toast('Hanya Admin yang dapat menghapus barang temuan.');
    return;
  }

  if (!id) {
    toast('ID barang temuan tidak ditemukan.');
    return;
  }

  const item = foundItems.find(row => row.id === id);

  if (!item) {
    toast('Data barang temuan tidak ditemukan. Refresh data terlebih dahulu.');
    return;
  }

  const confirmed = window.confirm(
    'Yakin ingin menghapus barang temuan ini?\n\n' +
    'SKU: ' + item.sku + '\n' +
    'Lokasi: ' + item.location + '\n' +
    'Qty: ' + item.qty + '\n\n' +
    'Data yang dihapus tidak dapat dikembalikan.'
  );

  if (!confirmed) return;

  try {
    const { data, error } = await sb
      .from('stock_found_items')
      .delete()
      .eq('id', id)
      .select('id');

    if (error) throw error;

    if (!data || data.length === 0) {
      throw new Error(
        'Data tidak terhapus. Periksa izin DELETE pada Supabase RLS.'
      );
    }

    await loadFoundItems();
    renderFoundItems();

    toast('Barang temuan berhasil dihapus.');

  } catch (e) {
    console.error('Delete found item error:', e);
    toast('Gagal menghapus barang temuan: ' + e.message);
  }
}

window.deleteFoundItem = deleteFoundItem;

/* =====================================================
   COUNTING - OPEN DIALOG
===================================================== */

function openCount(id) {
  const i = items.find(x => x.id === id);

  if (!i) return;

  /*
    Ambil hasil terakhir milik anggota yang login.
    Jika status sebelumnya Recount, hasil sebelumnya
    tetap ditampilkan sebagai referensi.
  */

  const c = getLatestCount(id);

  const dialog = $('countDialog');
  const qtyInput = $('qtyInput');

  if (!dialog || !qtyInput) {
    toast('Dialog counting atau kolom Qty Count tidak ditemukan.');
    return;
  }

  $('countItemId').value = id;

  $('countItem').textContent =
    `${i.location} • ${i.part_no} • ${i.description}`;

  qtyInput.disabled = false;
  qtyInput.readOnly = false;
  qtyInput.value = c?.qty_count ?? '';

  if ($('countNote')) {
    $('countNote').value = c?.note ?? '';
    $('countNote').disabled = false;
    $('countNote').readOnly = false;
  }

  if (!dialog.open) {
    dialog.showModal();
  }

  requestAnimationFrame(() => {
    qtyInput.focus();
    qtyInput.select();
  });
}

/* =====================================================
   COUNTING - SAVE NEW HISTORY
===================================================== */

async function saveCount(e) {
  e.preventDefault();

  if (!session?.user?.id) {
    toast('Sesi login tidak ditemukan. Silakan login kembali.');
    return;
  }

  const id = $('countItemId')?.value || '';
  const qtyInput = $('qtyInput');

  if (!id || !qtyInput) {
    toast('Data counting tidak ditemukan.');
    return;
  }

  const rawQty = String(qtyInput.value ?? '').trim();

  if (rawQty === '') {
    toast('Qty Count wajib diisi.');
    qtyInput.focus();
    return;
  }

  const qty = Number(rawQty);

  if (!Number.isFinite(qty) || qty < 0) {
    toast('Qty Count tidak valid. Masukkan angka 0 atau lebih.');
    qtyInput.focus();
    return;
  }

  const previousCount = getLatestCount(id);

  /*
    PENTING:
    Setiap submit selalu membuat BARIS BARU.
    Tidak menggunakan upsert.
    Data counting sebelumnya tidak ditimpa.

    Jika sebelumnya Recount, hasil baru akan menjadi
    hasil terbaru dengan status submitted.
  */

  const payload = {
    item_id: id,
    member_id: session.user.id,
    qty_count: qty,
    note: $('countNote')?.value.trim() || '',
    status: 'submitted',
    counted_at: new Date().toISOString()
  };

  const saveButton = $('saveCount');
  const originalText = saveButton?.textContent;

  try {
    if (saveButton) {
      saveButton.disabled = true;
      saveButton.textContent = 'Menyimpan...';
    }

    const { data, error } = await sb
      .from('stock_counts')
      .insert(payload)
      .select()
      .single();

    if (error) throw error;

    if (!data) {
      throw new Error('Data counting tidak berhasil dikembalikan oleh database.');
    }

    $('countDialog')?.close();

    if (previousCount?.status === 'recount') {
      toast('Hasil Recount berhasil disimpan sebagai riwayat baru.');
    } else if (previousCount) {
      toast('Counting terbaru berhasil disimpan. Riwayat sebelumnya tetap ada.');
    } else {
      toast('Hasil counting berhasil dikirim.');
    }

    await refresh();

  } catch (e) {
    console.error('Save count error:', e);
    toast('Gagal menyimpan: ' + e.message);

  } finally {
    if (saveButton) {
      saveButton.disabled = false;
      saveButton.textContent = originalText || 'Submit Counting';
    }
  }
}

/* =====================================================
   ADMIN VERIFICATION
   HANYA HASIL TERBARU PER SKU
===================================================== */

function renderVerification() {
  if (!$('verifyRows')) return;

  const f = $('verifyFilter')?.value || '';

  /*
    Verification hanya menampilkan satu hasil terbaru
    untuk setiap SKU. Riwayat lama tetap tersimpan
    dan tersedia di sheet Riwayat Counting pada Excel.
  */

  const latestCounts = getLatestCountsPerItem(counts);

  const list = latestCounts.filter(c => {
    const item = items.find(x => x.id === c.item_id);

    if (!item) return false;

    const actualStatus = getVerificationStatus(c, item);

    return !f || actualStatus === f;
  });

  $('verifyRows').innerHTML =
    list.map(c => {
      const i = items.find(x => x.id === c.item_id);

      if (!i) return '';

      const sys = Number(systemQty[i.id] ?? 0);
      const qty = Number(c.qty_count);
      const variance = qty - sys;

      const actualStatus = getVerificationStatus(c, i);

      const approved = actualStatus === 'approved';
      const recount = actualStatus === 'recount';

      return `
        <tr>
          <td>${esc(members[c.member_id] || 'Member')}</td>
          <td>${esc(i.location)}</td>
          <td>${esc(i.part_no)}</td>
          <td>${num(sys)}</td>
          <td>${num(qty)}</td>

          <td style="color:${variance ? '#c33b46' : '#16845b'}">
            ${num(variance)}
          </td>

          <td>${badge(actualStatus)}</td>

          <td>
            <input
              id="note-${esc(c.id)}"
              value="${esc(c.admin_note || '')}"
              placeholder="Catatan admin"
            >
          </td>

          <td>
            <div class="inline-filters">
              <button
                type="button"
                class="action"
                ${approved ? 'disabled' : ''}
                onclick="verifyCount('${c.id}','approved')">
                ${approved ? '✓ Approved' : 'Approve'}
              </button>

              <button
                type="button"
                class="action danger"
                ${recount ? 'disabled' : ''}
                onclick="verifyCount('${c.id}','recount')">
                ${recount ? '↻ Recount' : 'Recount'}
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('') ||
    '<tr><td colspan="9">Belum ada hasil counting terbaru.</td></tr>';
}

/* =====================================================
   ADMIN VERIFY COUNT
===================================================== */

async function verifyCount(id, status) {
  if (!isAdmin()) {
    toast('Hanya Admin yang dapat melakukan verifikasi.');
    return;
  }

  if (!session?.user?.id) {
    toast('Sesi login tidak ditemukan. Silakan login kembali.');
    return;
  }

  if (!['approved', 'recount'].includes(status)) {
    toast('Status verifikasi tidak valid.');
    return;
  }

  const noteInput = $('note-' + id);
  const note = noteInput?.value || '';

  const buttons = document.querySelectorAll(
    `button[onclick*="verifyCount('${id}'"]`
  );

  try {
    buttons.forEach(btn => {
      btn.disabled = true;
    });

    const { data, error } = await sb
      .from('stock_counts')
      .update({
        status: status,
        admin_note: note,
        verified_at: new Date().toISOString(),
        verified_by: session.user.id
      })
      .eq('id', id)
      .select('id,status,admin_note,verified_at,verified_by')
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      throw new Error(
        'Database tidak mengembalikan data yang diperbarui. ' +
        'Periksa kebijakan RLS UPDATE pada tabel stock_counts.'
      );
    }

    const index = counts.findIndex(c => c.id === id);

    if (index >= 0) {
      counts[index] = {
        ...counts[index],
        ...data
      };
    }

    renderAll();

    toast(
      status === 'approved'
        ? 'Counting terbaru berhasil di-Approve.'
        : 'Counting diminta Recount. Anggota dapat mengirim hitungan baru.'
    );

    await refresh();

  } catch (e) {
    console.error('Verification error:', e);

    toast('Gagal verifikasi: ' + e.message);

    buttons.forEach(btn => {
      btn.disabled = false;
    });
  }
}


/* =====================================================
   EXPORT EXCEL - STOCK OPNAME
   SHEET 1: HASIL TERBARU
   SHEET 2: SELURUH RIWAYAT COUNTING
   WAKTU VERIFIKASI: TERMASUK SETELAH RECOUNT
===================================================== */

async function exportExcel() {
  if (!isAdmin()) {
    toast('Hanya Admin yang dapat melakukan export.');
    return;
  }

  if (!window.XLSX) {
    toast('Library Excel belum tersedia.');
    return;
  }

  const btn = $('exportBtn');

  if (!btn) {
    toast('Tombol Export tidak ditemukan.');
    return;
  }

  const originalText = btn.textContent;

  try {
    btn.disabled = true;
    btn.textContent = 'Menyiapkan Excel...';

    const allCounts = await loadAllRows(() =>
      sb.from('stock_counts')
        .select('*')
        .order('counted_at', { ascending: true })
    );

    const memberIds = [
      ...new Set(allCounts.map(c => c.member_id).filter(Boolean))
    ];

    const memberNames = {};

    for (let i = 0; i < memberIds.length; i += 500) {
      const batchIds = memberIds.slice(i, i + 500);

      const { data, error } = await sb
        .from('profiles')
        .select('id,full_name,username')
        .in('id', batchIds);

      if (error) throw error;

      (data || []).forEach(m => {
        memberNames[m.id] =
          m.full_name ||
          m.username ||
          m.id;
      });
    }

    /*
      HASIL TERBARU PER SKU
      Termasuk hasil Recount terbaru.
    */

    const latestCounts = getLatestCountsPerItem(allCounts);

    const latestByItem = {};

    latestCounts.forEach(c => {
      latestByItem[c.item_id] = c;
    });

    /* ==========================================
       SHEET 1 - HASIL STOCK OPNAME TERBARU
    ========================================== */

    const rows = [];
    let no = 1;

    items.forEach(item => {
      const sys = Number(systemQty[item.id] ?? 0);
      const c = latestByItem[item.id];

      if (!c) {
        rows.push({
          'NO': no++,
          'LOCATION': item.location || '',
          'PART_NO': item.part_no || '',
          'DESCRIPTION': item.description || '',
          'QTY SYSTEM': sys,
          'NAMA ANGGOTA': '-',
          'QTY COUNT': '',
          'SELISIH': '',
          'STATUS': 'BELUM COUNT',
          'STATUS VERIFIKASI': '',
          'CATATAN MEMBER': '',
          'CATATAN ADMIN': '',
          'BANK': item.bank || '',
          'BAY': item.bay || '',
          'LEVEL': item.level || '',
          'WAKTU COUNTING': '',
          'WAKTU VERIFIKASI': ''
        });

        return;
      }

      const qty = Number(c.qty_count);
      const variance = qty - sys;
      const verificationStatus = getVerificationStatus(c, item);

      let countStatus = variance === 0 ? 'VALID' : 'NOT VALID';

      if (c.status === 'recount') {
        countStatus = 'RECOUNT';
      }

      if (c.status === 'approved') {
        countStatus = 'APPROVED';
      }

      rows.push({
        'NO': no++,
        'LOCATION': item.location || '',
        'PART_NO': item.part_no || '',
        'DESCRIPTION': item.description || '',
        'QTY SYSTEM': sys,
        'NAMA ANGGOTA': memberNames[c.member_id] || 'Member',
        'QTY COUNT': qty,
        'SELISIH': variance,
        'STATUS': countStatus,
        'STATUS VERIFIKASI': statusLabel(verificationStatus),
        'CATATAN MEMBER': c.note || '',
        'CATATAN ADMIN': c.admin_note || '',
        'BANK': item.bank || '',
        'BAY': item.bay || '',
        'LEVEL': item.level || '',
        'WAKTU COUNTING': c.counted_at
          ? localDateTime(c.counted_at)
          : localDateTime(c.created_at),
        'WAKTU VERIFIKASI': c.verified_at
          ? localDateTime(c.verified_at)
          : ''
      });
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);

    worksheet['!cols'] = [
      { wch: 7 },
      { wch: 18 },
      { wch: 22 },
      { wch: 35 },
      { wch: 15 },
      { wch: 25 },
      { wch: 15 },
      { wch: 15 },
      { wch: 18 },
      { wch: 22 },
      { wch: 30 },
      { wch: 30 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 25 },
      { wch: 25 }
    ];

    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(
      workbook,
      worksheet,
      'Hasil Stock Opname'
    );

    /* ==========================================
       SHEET 2 - RIWAYAT SELURUH COUNTING
    ========================================== */

    const historyRows = [];

    const sortedHistory = [...allCounts].sort((a, b) =>
      countTimestamp(a) - countTimestamp(b)
    );

    sortedHistory.forEach(c => {
      const item = items.find(x => x.id === c.item_id);

      if (!item) return;

      const sys = Number(systemQty[item.id] ?? 0);
      const qty = Number(c.qty_count);
      const variance = qty - sys;

      const latest = latestByItem[item.id]?.id === c.id;

      historyRows.push({
        'NO': historyRows.length + 1,
        'LOCATION': item.location || '',
        'PART_NO': item.part_no || '',
        'DESCRIPTION': item.description || '',
        'NAMA ANGGOTA': memberNames[c.member_id] || 'Member',
        'QTY SYSTEM': sys,
        'QTY COUNT': qty,
        'SELISIH': variance,
        'STATUS COUNTING': c.status || '',
        'STATUS VERIFIKASI': statusLabel(
          getVerificationStatus(c, item)
        ),
        'HASIL TERBARU': latest ? 'YA' : 'TIDAK',
        'CATATAN MEMBER': c.note || '',
        'CATATAN ADMIN': c.admin_note || '',
        'WAKTU COUNTING': c.counted_at
          ? localDateTime(c.counted_at)
          : localDateTime(c.created_at),
        'WAKTU VERIFIKASI': c.verified_at
          ? localDateTime(c.verified_at)
          : '',
        'VERIFIED BY': c.verified_by || ''
      });
    });

    const historySheet = XLSX.utils.json_to_sheet(historyRows);

    historySheet['!cols'] = [
      { wch: 7 },
      { wch: 18 },
      { wch: 22 },
      { wch: 35 },
      { wch: 25 },
      { wch: 15 },
      { wch: 15 },
      { wch: 15 },
      { wch: 20 },
      { wch: 22 },
      { wch: 15 },
      { wch: 30 },
      { wch: 30 },
      { wch: 25 },
      { wch: 25 },
      { wch: 38 }
    ];

    XLSX.utils.book_append_sheet(
      workbook,
      historySheet,
      'Riwayat Counting'
    );

    /* ==========================================
       SHEET 3 - RINGKASAN
    ========================================== */

    const totalSku = items.length;
    const totalLatestCount = latestCounts.length;

    const totalNotCounted = items.filter(item =>
      !latestByItem[item.id]
    ).length;

    let totalValid = 0;
    let totalNotValid = 0;
    let totalApproved = 0;
    let totalRecount = 0;
    let totalQtySystem = 0;
    let totalQtyCount = 0;

    items.forEach(item => {
      totalQtySystem += Number(systemQty[item.id] ?? 0);

      const c = latestByItem[item.id];

      if (!c) return;

      const qty = Number(c.qty_count);
      const sys = Number(systemQty[item.id] ?? 0);

      totalQtyCount += qty;

      const verificationStatus = getVerificationStatus(c, item);

      if (verificationStatus === 'approved') {
        totalApproved++;
      } else if (verificationStatus === 'recount') {
        totalRecount++;
      } else if (qty === sys) {
        totalValid++;
      } else {
        totalNotValid++;
      }
    });

    const summary = [
      { 'KETERANGAN': 'Total SKU', 'JUMLAH': totalSku },
      { 'KETERANGAN': 'Total SKU Sudah Count', 'JUMLAH': totalLatestCount },
      { 'KETERANGAN': 'Total SKU Belum Count', 'JUMLAH': totalNotCounted },
      { 'KETERANGAN': 'Hasil Counting Valid', 'JUMLAH': totalValid },
      { 'KETERANGAN': 'Hasil Counting Not Valid', 'JUMLAH': totalNotValid },
      { 'KETERANGAN': 'Total Approved', 'JUMLAH': totalApproved },
      { 'KETERANGAN': 'Total Recount', 'JUMLAH': totalRecount },
      { 'KETERANGAN': 'Total Riwayat Counting', 'JUMLAH': allCounts.length },
      { 'KETERANGAN': 'Total Qty System', 'JUMLAH': totalQtySystem },
      { 'KETERANGAN': 'Total Qty Count Terbaru', 'JUMLAH': totalQtyCount },
      { 'KETERANGAN': 'Total Variance', 'JUMLAH': totalQtyCount - totalQtySystem },
      {
        'KETERANGAN': 'Waktu Export',
        'JUMLAH': localDateTime(new Date().toISOString())
      }
    ];

    const summarySheet = XLSX.utils.json_to_sheet(summary);

    summarySheet['!cols'] = [
      { wch: 35 },
      { wch: 30 }
    ];

    XLSX.utils.book_append_sheet(
      workbook,
      summarySheet,
      'Ringkasan'
    );

    const date = new Date().toLocaleDateString('sv-SE', {
      timeZone: 'Asia/Jakarta'
    });

    const fileName = `HASIL_STOCK_OPNAME_${date}.xlsx`;

    XLSX.writeFile(workbook, fileName);

    toast(
      `Export berhasil. ${totalLatestCount} hasil terbaru dan ${allCounts.length} riwayat counting diekspor.`
    );

  } catch (e) {
    console.error('Export Excel error:', e);
    toast('Export gagal: ' + e.message);

  } finally {
    btn.disabled = false;
    btn.textContent = originalText || '↓ Export Excel';
  }
}

window.exportExcel = exportExcel;

/* =====================================================
   IMPORT EXCEL
===================================================== */

function normalizeHeader(x) {
  return String(x ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function parseQty(value) {
  if (typeof value === 'number') return value;

  let s = String(value ?? '')
    .trim()
    .replace(/\s/g, '');

  if (!s) return NaN;

  if (s.includes(',') && s.includes('.')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }

  return Number(s);
}

async function importExcel() {
  if (!isAdmin()) {
    toast('Hanya Admin yang dapat melakukan import.');
    return;
  }

  const file = $('excelFile')?.files?.[0];

  if (!file) {
    showMessage('importMsg', 'Pilih file Excel terlebih dahulu.', true);
    return;
  }

  if (!window.XLSX) {
    showMessage('importMsg', 'Library Excel belum tersedia.', true);
    return;
  }

  const btn = $('importBtn');
  const originalText = btn?.textContent;

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Memproses Excel...';
    }

    const buf = await file.arrayBuffer();

    const book = XLSX.read(buf, {
      type: 'array',
      cellDates: false
    });

    const sheetName = book.SheetNames[0];

    if (!sheetName) {
      throw Error('Sheet Excel tidak ditemukan.');
    }

    const sheet = book.Sheets[sheetName];

    const rawRows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: '',
      raw: true,
      blankrows: false
    });

    if (!rawRows.length) {
      throw Error('Excel tidak memiliki data.');
    }

    let headerIndex = -1;
    let headers = [];

    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i].map(normalizeHeader);

      if (
        row.includes('location') &&
        row.includes('part no') &&
        row.includes('qty system')
      ) {
        headerIndex = i;
        headers = row;
        break;
      }
    }

    if (headerIndex === -1) {
      throw Error(
        'Header tidak ditemukan. Pastikan ada kolom LOCATION, PART_NO, dan QTY SYSTEM.'
      );
    }

    const col = {
      item_no: headers.findIndex(x => x === 'n0' || x === 'no'),
      location: headers.findIndex(x => x === 'location'),
      part_no: headers.findIndex(x => x === 'part no'),
      description: headers.findIndex(x => x === 'description'),
      qty_system: headers.findIndex(x => x === 'qty system'),
      bank: headers.findIndex(x => x === 'bank'),
      bay: headers.findIndex(x => x === 'bay'),
      level: headers.findIndex(x => x === 'level')
    };

    for (const k of [
      'location',
      'part_no',
      'description',
      'qty_system',
      'bank',
      'bay',
      'level'
    ]) {
      if (col[k] < 0) {
        throw Error('Kolom wajib tidak ditemukan: ' + k);
      }
    }

    const grouped = new Map();

    let processedRows = 0;
    let skippedRows = 0;

    for (let i = headerIndex + 1; i < rawRows.length; i++) {
      const r = rawRows[i];

      if (!r || !r.some(v => String(v ?? '').trim() !== '')) {
        skippedRows++;
        continue;
      }

      const partNo = String(r[col.part_no] ?? '').trim();
      const location = String(r[col.location] ?? '').trim();

      if (!partNo || !location) {
        throw Error(
          `Baris Excel ${i + 1}: PART_NO atau LOCATION kosong. Import dibatalkan.`
        );
      }

      const qty = parseQty(r[col.qty_system]);

      if (!Number.isFinite(qty)) {
        throw Error(
          `Baris Excel ${i + 1}: Qty System tidak valid untuk SKU ${partNo}.`
        );
      }

      const key = JSON.stringify([
        partNo.toLowerCase().replace(/\s+/g, ' '),
        location.toLowerCase().replace(/\s+/g, ' ')
      ]);

      if (!grouped.has(key)) {
        grouped.set(key, {
          item: {
            item_no: col.item_no >= 0
              ? (Number(r[col.item_no]) || null)
              : null,

            location,
            part_no: partNo,
            description: String(r[col.description] ?? '').trim(),
            bank: String(r[col.bank] ?? '').trim(),
            bay: String(r[col.bay] ?? '').trim(),
            level: String(r[col.level] ?? '').trim()
          },
          qty_system: 0
        });
      }

      const group = grouped.get(key);

      group.qty_system += qty;
      processedRows++;
    }

    const skuGroups = [...grouped.values()];

    if (!skuGroups.length) {
      throw Error('Tidak ada data SKU yang dapat diimport.');
    }

    const importData = skuGroups.map(group => ({
      ...group.item,
      qty_system: group.qty_system
    }));

    if (btn) {
      btn.textContent = 'Reset dan Import Stock Opname...';
    }

    const { data: saved, error } = await sb.rpc(
      'reset_and_import_stock_opname',
      {
        p_items: importData
      }
    );

    if (error) throw error;

    if (saved !== skuGroups.length) {
      throw Error(
        'Jumlah SKU yang tersimpan tidak sesuai dengan jumlah SKU Excel.'
      );
    }

    const message =
      `Import dan Reset berhasil. ` +
      `${processedRows} baris data dibaca, ` +
      `${saved} SKU unik disimpan, ` +
      `${skippedRows} baris kosong dilewati. ` +
      `Qty System duplikat sudah dijumlahkan. ` +
      `Stock Opname dimulai kembali dari nol.`;

    showMessage('importMsg', message);
    toast('Reset dan Import Excel berhasil');

    await refresh();

  } catch (e) {
    console.error('Import Excel error:', e);

    showMessage(
      'importMsg',
      'Gagal: ' + (e.message || 'Terjadi kesalahan saat import.'),
      true
    );

    toast('Import gagal: ' + (e.message || 'Terjadi kesalahan.'));

  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalText || 'Import Excel';
    }
  }
}

/* =====================================================
   ADMIN - USER MANAGEMENT
===================================================== */

async function loadUsers() {
  if (!isAdmin()) return;

  const rows = $('userRows');

  if (rows) {
    rows.innerHTML =
      '<tr><td colspan="5">Memuat data user...</td></tr>';
  }

  try {
    users = await loadAllRows(() =>
      sb.from('profiles')
        .select('id,username,full_name,role,created_at')
        .order('created_at', { ascending: false })
    );

    renderUsers();

  } catch (e) {
    console.error('Load users error:', e);

    if (rows) {
      rows.innerHTML =
        `<tr><td colspan="5">${esc(e.message)}</td></tr>`;
    }

    toast('Gagal memuat user: ' + e.message);
  }
}

function renderUsers() {
  if (!$('userRows')) return;

  $('userRows').innerHTML =
    users.map(u => `
      <tr>
        <td>${esc(u.username || '-')}</td>
        <td>${esc(u.full_name || '-')}</td>
        <td>
          <span class="badge ${u.role === 'admin' ? 'approved' : 'submitted'}">
            ${u.role === 'admin' ? 'Admin' : 'Anggota'}
          </span>
        </td>
        <td>${u.created_at ? esc(localDateTime(u.created_at)) : '-'}</td>
        <td>
          ${esc(String(u.id || '').slice(0, 8))}
          ${
            u.username
              ? `<button type="button" class="action"
                   data-reset-user="${esc(u.username)}">
                   Reset Password
                 </button>`
              : ''
          }
        </td>
      </tr>
    `).join('') ||
    '<tr><td colspan="5">Belum ada user.</td></tr>';

  document.querySelectorAll('[data-reset-user]').forEach(btn => {
    btn.onclick = () => {
      resetUserPassword(btn.dataset.resetUser);
    };
  });
}

async function resetUserPassword(username) {
  if (!isAdmin()) {
    toast('Hanya Admin yang dapat reset password.');
    return;
  }

  if (!username) {
    toast('Username tidak ditemukan.');
    return;
  }

  const password = window.prompt(
    `Masukkan password baru untuk ${username} (minimal 6 karakter):`
  );

  if (password === null) return;

  if (password.length < 6) {
    toast('Password minimal 6 karakter.');
    return;
  }

  const confirmation = window.prompt(
    `Ulangi password baru untuk ${username}:`
  );

  if (confirmation === null) return;

  if (password !== confirmation) {
    toast('Konfirmasi password tidak cocok.');
    return;
  }

  if (!window.confirm(
    `Yakin ingin mengganti password akun ${username}?`
  )) {
    return;
  }

  try {
    toast('Sedang memperbarui password...');

    const { data, error } = await sb.functions.invoke(
      CREATE_USER_FUNCTION,
      {
        body: {
          action: 'reset_password',
          username,
          password
        }
      }
    );

    if (error) {
      let detail = error.message || 'Edge Function gagal dijalankan.';

      try {
        if (error.context) {
          const result = await error.context.json();
          detail = result.error || result.message || detail;
        }
      } catch (_) {}

      throw new Error(detail);
    }

    if (data?.error) {
      throw new Error(data.error);
    }

    toast(`Password ${username} berhasil diperbarui.`);

  } catch (e) {
    console.error('Reset password error:', e);
    toast('Gagal reset password: ' + e.message);
  }
}

async function createUser(e) {
  e.preventDefault();

  if (!isAdmin()) {
    toast('Hanya Admin yang dapat membuat user.');
    return;
  }

  const username = $('newUsername')?.value.trim() || '';
  const password = $('newPassword')?.value || '';
  const role = $('newRole')?.value || '';

  if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(username)) {
    showMessage(
      'userMsg',
      'USER NAME harus 3-30 karakter dan hanya boleh memakai huruf, angka, titik, garis bawah, atau tanda hubung.',
      true
    );
    return;
  }

  if (password.length < 6) {
    showMessage('userMsg', 'Password minimal 6 karakter.', true);
    return;
  }

  if (!['admin', 'member'].includes(role)) {
    showMessage('userMsg', 'Pilih role Admin atau Anggota.', true);
    return;
  }

  const btn = $('createUserBtn');
  const originalText = btn?.textContent;

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Membuat akun...';
    }

    showMessage('userMsg', 'Sedang membuat akun...');

    const { data, error } = await sb.functions.invoke(
      CREATE_USER_FUNCTION,
      {
        body: {
          username,
          password,
          role
        }
      }
    );

    if (error) {
      let detail = error.message || 'Edge Function gagal dijalankan.';

      try {
        if (error.context) {
          const response = await error.context.json();

          if (response?.error) {
            detail = response.error;
          } else if (response?.message) {
            detail = response.message;
          }
        }
      } catch (_) {}

      throw new Error(detail);
    }

    if (data?.error) {
      throw new Error(data.error);
    }

    $('userForm').reset();

    showMessage(
      'userMsg',
      `Akun ${username} berhasil dibuat dengan role ${role === 'admin' ? 'Admin' : 'Anggota'}.`
    );

    toast('Akun user berhasil dibuat');

    await loadUsers();

  } catch (e) {
    console.error('Create user error:', e);

    showMessage('userMsg', 'Gagal membuat akun: ' + e.message, true);
    toast('Gagal membuat akun: ' + e.message);

  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalText || 'Buat Akun';
    }
  }
}

/* =====================================================
   REALTIME
===================================================== */

function subscribe() {
  if (realtimeChannel) {
    sb.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }

  realtimeChannel = sb
    .channel('stock-opname-live')
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'stock_counts'
      },
      async () => {
        await loadAllRows();
        renderAll();
      }
    )
    .subscribe();
}
/* =====================================================
   NAVIGATION
===================================================== */

function showPage(name) {
  if (!isAdmin()) {
    if (!['work', 'access'].includes(name)) {
      name = 'work';
    }
  }

  document.querySelectorAll('.page').forEach(x => {
    x.classList.add('hidden');
  });

  const page = $(name + 'Page');

  if (!page) {
    console.error('Halaman tidak ditemukan:', name + 'Page');
    return;
  }

  page.classList.remove('hidden');

  document.querySelectorAll('.nav').forEach(x => {
    x.classList.toggle('active', x.dataset.page === name);
  });

  const titles = {
    dashboard: 'Dashboard',
    work: 'Data Counting',
    verification: 'Verification',
    import: 'Import Excel',
    users: 'Manajemen User',
    access: 'ACCES / Barang Temuan'
  };

  if ($('pageTitle')) {
    $('pageTitle').textContent = titles[name] || 'Stock Opname';
  }

  if (name === 'users' && isAdmin()) {
    loadUsers();
  }

  if (name === 'verification' && isAdmin()) {
    renderVerification();
  }

  if (name === 'access') {
    loadFoundItems()
      .then(renderFoundItems)
      .catch(e => {
        console.error('Load ACCES error:', e);
        toast('Gagal memuat barang temuan: ' + e.message);
      });
  }
}

/* =====================================================
   EVENT LISTENERS
===================================================== */

if ($('loginBtn')) {
  $('loginBtn').onclick = login;
}

if ($('password')) {
  $('password').addEventListener('keydown', e => {
    if (e.key === 'Enter') login();
  });
}

if ($('logoutBtn')) {
  $('logoutBtn').onclick = async () => {
    try {
      if (realtimeChannel) {
        await sb.removeChannel(realtimeChannel);
      }

      await sb.auth.signOut();

      location.reload();

    } catch (e) {
      toast('Logout gagal: ' + e.message);
    }
  };
}

document.querySelectorAll('.nav').forEach(b => {
  b.onclick = () => showPage(b.dataset.page);
});

if ($('countForm')) {
  $('countForm').addEventListener('submit', saveCount);
}

if ($('foundForm')) {
  $('foundForm').addEventListener('submit', saveFoundItem);
}

if ($('importBtn')) {
  $('importBtn').onclick = importExcel;
}

if ($('exportBtn')) {
  $('exportBtn').onclick = exportExcel;
}

if ($('exportFoundBtn')) {
  $('exportFoundBtn').onclick = exportFoundExcel;
}

if ($('verifyFilter')) {
  $('verifyFilter').onchange = renderVerification;
}

if ($('dashBank')) {
  $('dashBank').onchange = renderDashboard;
}

if ($('dashLevel')) {
  $('dashLevel').onchange = renderDashboard;
}

if ($('userForm')) {
  $('userForm').onsubmit = createUser;
}

if ($('reloadUsersBtn')) {
  $('reloadUsersBtn').onclick = loadUsers;
}

[
  'fBank',
  'fBay',
  'fLevel',
  'fRack',
  'fSku',
  'fStatus'
].forEach(id => {
  if ($(id)) {
    $(id).addEventListener('input', renderWork);
    $(id).addEventListener('change', renderWork);
  }
});

/* =====================================================
   INITIALIZATION
===================================================== */

(async () => {
  try {
    await boot();

  } catch (e) {
    console.error('Stock Opname initialization error:', e);

    if ($('loginView')) {
      $('loginView').classList.remove('hidden');
    }

    if ($('appView')) {
      $('appView').classList.add('hidden');
    }

    showMessage(
      'loginMsg',
      'Gagal memuat aplikasi: ' + e.message,
      true
    );
  }
})();

/* =====================================================
   GLOBAL FUNCTIONS FOR HTML BUTTONS
===================================================== */

window.openCount = openCount;
window.verifyCount = verifyCount;
window.showPage = showPage;
window.exportExcel = exportExcel;
window.exportFoundExcel = exportFoundExcel;
window.resetUserPassword = resetUserPassword;
window.saveFoundItem = saveFoundItem;


/* =====================================================
   MASTER SKU + INTEGRASI ACCES
   SUMBER DATA: public.stock_sku_master

   - Admin upload Master SKU dari Excel
   - SKU duplikat dilewati
   - Anggota dapat mendaftarkan SKU baru dari ACCES
   - Description otomatis dicari berdasarkan SKU
   - Tidak mengubah stock_items / stock_counts /
     stock_system_qty / stock_found_items
===================================================== */

let skuMasterRows = [];
let masterSkuPreview = [];
let masterSkuPreviewReady = false;

/* =====================================================
   HELPER MASTER SKU
===================================================== */

function normalizeSku(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function normalizeSkuHeader(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getSkuMasterDescription(partNo) {
  const key = normalizeSku(partNo);

  const found = skuMasterRows.find(
    x => normalizeSku(x.part_no) === key
  );

  return found?.description || '';
}

async function loadSkuMaster() {
  skuMasterRows = await loadAllRows(() =>
    sb.from('stock_sku_master')
      .select('part_no,description,created_at')
      .order('part_no')
  );

  return skuMasterRows;
}

/*
  Daftarkan SKU baru.
  Jika SKU sudah ada, gunakan data yang sudah terdaftar.
  Unique index stock_sku_master_part_no_key mencegah duplikat.
*/

async function registerSkuMaster(partNo, description) {
  const sku = String(partNo ?? '').trim();
  const desc = String(description ?? '').trim();

  if (!sku) {
    throw new Error('SKU / Part Number wajib diisi.');
  }

  if (!desc) {
    throw new Error('Description wajib diisi.');
  }

  const existing = skuMasterRows.find(
    x => normalizeSku(x.part_no) === normalizeSku(sku)
  );

  if (existing) {
    return {
      created: false,
      item: existing
    };
  }

  const { data, error } = await sb
    .from('stock_sku_master')
    .upsert(
      {
        part_no: sku,
        description: desc
      },
      {
        onConflict: 'part_no',
        ignoreDuplicates: true
      }
    )
    .select('part_no,description,created_at');

  if (error) throw error;

  let saved = data?.[0] || null;

  if (!saved) {
    const { data: existingData, error: existingError } = await sb
      .from('stock_sku_master')
      .select('part_no,description,created_at')
      .eq('part_no', sku)
      .maybeSingle();

    if (existingError) throw existingError;

    saved = existingData;
  }

  if (!saved) {
    throw new Error(
      'SKU belum dapat dibaca setelah pendaftaran. Periksa kebijakan RLS.'
    );
  }

  const index = skuMasterRows.findIndex(
    x => normalizeSku(x.part_no) === normalizeSku(saved.part_no)
  );

  if (index >= 0) {
    skuMasterRows[index] = saved;
  } else {
    skuMasterRows.push(saved);
  }

  return {
    created: Boolean(data?.length),
    item: saved
  };
}
/* =====================================================
   ACCES - TAMBAHKAN KOLOM DESCRIPTION OTOMATIS
===================================================== */

function ensureFoundDescriptionInput() {
  const skuInput = $('foundSku');

  if (!skuInput) return null;

  let descriptionInput = $('foundDescription');

  if (descriptionInput) return descriptionInput;

  const wrapper = document.createElement('div');

  wrapper.className = 'form-group';
  wrapper.style.marginTop = '10px';

  wrapper.innerHTML = `
    <label for="foundDescription">
      DESCRIPTION
    </label>

    <input
      type="text"
      id="foundDescription"
      name="foundDescription"
      placeholder="Description barang"
      autocomplete="off"
      required
    >

    <small id="foundDescriptionMsg">
      Description otomatis terisi jika SKU sudah terdaftar.
    </small>
  `;

  const parent = skuInput.parentElement;

  if (parent?.parentElement) {
    parent.insertAdjacentElement('afterend', wrapper);
  } else {
    skuInput.insertAdjacentElement('afterend', wrapper);
  }

  return $('foundDescription');
}

function setFoundDescriptionMessage(message, isError = false) {
  const el = $('foundDescriptionMsg');

  if (!el) return;

  el.textContent = message;
  el.style.color = isError ? '#c33b46' : '';
}

/*
  Cari SKU saat anggota mengetik atau selesai mengisi SKU.
  Jika ditemukan, Description otomatis diisi.
  Jika tidak ditemukan, anggota dapat mengisi Description baru.
*/

async function lookupFoundSku() {
  const skuInput = $('foundSku');
  const descriptionInput = ensureFoundDescriptionInput();

  if (!skuInput || !descriptionInput) return;

  const sku = skuInput.value.trim();

  if (!sku) {
    descriptionInput.value = '';
    descriptionInput.readOnly = false;

    setFoundDescriptionMessage(
      'Description otomatis terisi jika SKU sudah terdaftar.'
    );

    return;
  }

  try {
    const cached = getSkuMasterDescription(sku);

    if (cached) {
      descriptionInput.value = cached;
      descriptionInput.readOnly = true;

      setFoundDescriptionMessage(
        'SKU ditemukan di Master SKU. Description terisi otomatis.'
      );

      return;
    }

    /*
      Cari langsung ke database agar data terbaru
      dari anggota lain juga dapat ditemukan.
    */

    const { data, error } = await sb
      .from('stock_sku_master')
      .select('id,part_no,description')
      .eq('part_no', sku)
      .maybeSingle();

    if (error) throw error;

    if (data) {
      const index = skuMasterRows.findIndex(
        x => normalizeSku(x.part_no) === normalizeSku(data.part_no)
      );

      if (index >= 0) {
        skuMasterRows[index] = {
          ...skuMasterRows[index],
          ...data
        };
      } else {
        skuMasterRows.push(data);
      }

      descriptionInput.value = data.description || '';
      descriptionInput.readOnly = true;

      setFoundDescriptionMessage(
        'SKU ditemukan di Master SKU. Description terisi otomatis.'
      );

    } else {
      descriptionInput.value = '';
      descriptionInput.readOnly = false;

      setFoundDescriptionMessage(
        'SKU belum terdaftar. Isi Description untuk mendaftarkan SKU baru.'
      );
    }

  } catch (e) {
    console.error('Lookup SKU error:', e);

    descriptionInput.readOnly = false;

    setFoundDescriptionMessage(
      'Gagal mencari SKU: ' + e.message,
      true
    );
  }
}

/* =====================================================
   ACCES - SIMPAN BARANG TEMUAN
   SEKALIGUS DAFTARKAN SKU BARU JIKA BELUM ADA
===================================================== */

async function saveFoundItem(e) {
  e.preventDefault();

  if (!session?.user?.id) {
    toast('Sesi login tidak ditemukan. Silakan login kembali.');
    return;
  }

  const sku = $('foundSku')?.value.trim() || '';
  const description =
    $('foundDescription')?.value.trim() || '';

  const location = $('foundLocation')?.value.trim() || '';
  const qtyRaw = String($('foundQty')?.value ?? '').trim();
  const note = $('foundNote')?.value.trim() || '';

  if (!sku) {
    toast('SKU barang temuan wajib diisi.');
    $('foundSku')?.focus();
    return;
  }

  if (!description) {
    toast('Description barang wajib diisi.');
    $('foundDescription')?.focus();
    return;
  }

  if (!location) {
    toast('Lokasi barang temuan wajib diisi.');
    $('foundLocation')?.focus();
    return;
  }

  if (qtyRaw === '') {
    toast('Qty barang temuan wajib diisi.');
    $('foundQty')?.focus();
    return;
  }

  const qty = Number(qtyRaw);

  if (!Number.isFinite(qty) || qty < 0) {
    toast('Qty harus berupa angka 0 atau lebih.');
    $('foundQty')?.focus();
    return;
  }

  const btn = $('foundSubmitBtn');
  const originalText = btn?.textContent;

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
    }

    showMessage(
      'foundMsg',
      'Memeriksa Master SKU dan menyimpan barang temuan...'
    );

    /*
      Jika SKU sudah ada:
      gunakan Description yang sudah terdaftar.

      Jika SKU belum ada:
      daftarkan ke stock_sku_master terlebih dahulu.
    */

    const skuResult = await registerSkuMaster(
      sku,
      description
    );

    const finalDescription =
      skuResult.item.description || description;

    const { error } = await sb
      .from('stock_found_items')
      .insert({
        member_id: session.user.id,
        sku: skuResult.item.part_no,
        location,
        qty,
        note
      });

    if (error) throw error;

    $('foundForm')?.reset();

    const descriptionInput = $('foundDescription');

    if (descriptionInput) {
      descriptionInput.readOnly = false;
      descriptionInput.value = '';
    }

    setFoundDescriptionMessage(
      'Description otomatis terisi jika SKU sudah terdaftar.'
    );

    showMessage(
      'foundMsg',
      skuResult.created
        ? 'SKU baru berhasil didaftarkan ke Master SKU dan barang temuan berhasil disimpan.'
        : 'Barang temuan berhasil disimpan.'
    );

    toast(
      skuResult.created
        ? 'SKU baru dan barang temuan berhasil disimpan.'
        : 'Barang temuan berhasil disimpan.'
    );

    await Promise.all([
      loadSkuMaster(),
      loadFoundItems()
    ]);

    renderFoundItems();

  } catch (e) {
    console.error('Save found item error:', e);

    showMessage(
      'foundMsg',
      'Gagal menyimpan barang temuan: ' + e.message,
      true
    );

    toast('Gagal menyimpan barang temuan: ' + e.message);

  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalText || 'Simpan Barang Temuan';
    }
  }
}

/* =====================================================
   EXPORT ACCES - DENGAN DESCRIPTION
===================================================== */

async function exportFoundExcel() {
  if (!isAdmin()) {
    toast('Hanya Admin yang dapat melakukan export ACCES.');
    return;
  }

  if (!window.XLSX) {
    toast('Library Excel belum tersedia.');
    return;
  }

  const btn = $('exportFoundBtn');

  if (!btn) {
    toast('Tombol Export Excel ACCES tidak ditemukan.');
    return;
  }

  const originalText = btn.textContent;

  try {
    btn.disabled = true;
    btn.textContent = 'Menyiapkan Excel...';

    const [allFoundItems] = await Promise.all([
      loadAllRows(() =>
        sb.from('stock_found_items')
          .select('*')
          .order('created_at', { ascending: true })
      ),
      loadSkuMaster()
    ]);

    const memberIds = [
      ...new Set(
        allFoundItems
          .map(item => item.member_id)
          .filter(Boolean)
      )
    ];

    const memberNames = {};

    for (let i = 0; i < memberIds.length; i += 500) {
      const batchIds = memberIds.slice(i, i + 500);

      const { data, error } = await sb
        .from('profiles')
        .select('id,full_name,username')
        .in('id', batchIds);

      if (error) throw error;

      (data || []).forEach(member => {
        memberNames[member.id] =
          member.full_name ||
          member.username ||
          member.id;
      });
    }

    const rows = allFoundItems.map((item, index) => ({
      'NO': index + 1,
      'SKU / PART NUMBER': item.sku || '',
      'DESCRIPTION': getSkuMasterDescription(item.sku) || '',
      'LOCATION': item.location || '',
      'QTY TEMUAN': Number(item.qty || 0),
      'CATATAN': item.note || '',
      'INPUT OLEH': memberNames[item.member_id] || 'Anggota',
      'WAKTU INPUT': item.created_at
        ? localDateTime(item.created_at)
        : ''
    }));

    const worksheet = XLSX.utils.json_to_sheet(rows);

    worksheet['!cols'] = [
      { wch: 8 },
      { wch: 25 },
      { wch: 40 },
      { wch: 22 },
      { wch: 15 },
      { wch: 40 },
      { wch: 25 },
      { wch: 25 }
    ];

    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(
      workbook,
      worksheet,
      'ACCES Barang Temuan'
    );

    const summary = [
      {
        'KETERANGAN': 'Total Data Barang Temuan',
        'JUMLAH': allFoundItems.length
      },
      {
        'KETERANGAN': 'Total Qty Temuan',
        'JUMLAH': allFoundItems.reduce(
          (sum, item) => sum + Number(item.qty || 0),
          0
        )
      },
      {
        'KETERANGAN': 'Waktu Export',
        'JUMLAH': localDateTime(new Date().toISOString())
      }
    ];

    const summarySheet = XLSX.utils.json_to_sheet(summary);

    summarySheet['!cols'] = [
      { wch: 32 },
      { wch: 30 }
    ];

    XLSX.utils.book_append_sheet(
      workbook,
      summarySheet,
      'Ringkasan'
    );

    const date = new Date().toLocaleDateString('sv-SE', {
      timeZone: 'Asia/Jakarta'
    });

    XLSX.writeFile(
      workbook,
      `ACCES_BARANG_TEMUAN_${date}.xlsx`
    );

    toast(
      `Export ACCES berhasil. ${allFoundItems.length} data diekspor.`
    );

  } catch (e) {
    console.error('Export ACCES error:', e);
    toast('Export ACCES gagal: ' + e.message);

  } finally {
    btn.disabled = false;
    btn.textContent = originalText || '↓ Export Excel';
  }
}

window.exportFoundExcel = exportFoundExcel;

/* =====================================================
   MASTER SKU - PREVIEW EXCEL
===================================================== */

function getMasterSkuColumnIndexes(headers) {
  const normalized = headers.map(normalizeSkuHeader);

  const skuAliases = [
    'partno',
    'sku',
    'skupartnumber',
    'partnumber',
    'material',
    'materialnumber'
  ];

  const descriptionAliases = [
    'description',
    'partname',
    'materialdescription',
    'itemdescription',
    'nama',
    'namabarang'
  ];

  return {
    sku: normalized.findIndex(x => skuAliases.includes(x)),
    description: normalized.findIndex(
      x => descriptionAliases.includes(x)
    )
  };
}

function renderMasterSkuPreview() {
  const rows = $('masterSkuPreviewRows');
  const info = $('masterSkuPreviewInfo');
  const importBtn = $('importMasterSkuBtn');

  if (!rows) return;

  const validRows = masterSkuPreview.filter(x => x.valid);
  const invalidRows = masterSkuPreview.filter(x => !x.valid);

  rows.innerHTML = masterSkuPreview.map((item, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${esc(item.part_no || '-')}</td>
      <td>${esc(item.description || '-')}</td>
      <td>
        ${
          item.valid
            ? '<span class="badge approved">Valid</span>'
            : `<span class="badge not_valid">${esc(item.error || 'Tidak valid')}</span>`
        }
      </td>
      <td>
        ${
          item.exists
            ? '<span class="badge submitted">Sudah Ada</span>'
            : '<span class="badge">Baru</span>'
        }
      </td>
    </tr>
  `).join('') || `
    <tr>
      <td colspan="5">Belum ada preview Excel.</td>
    </tr>
  `;

  if (info) {
    info.textContent =
      `Total baris: ${masterSkuPreview.length} | ` +
      `Valid: ${validRows.length} | ` +
      `Tidak valid: ${invalidRows.length} | ` +
      `Sudah ada di Master: ${masterSkuPreview.filter(x => x.exists).length} | ` +
      `SKU baru: ${masterSkuPreview.filter(x => x.valid && !x.exists).length}`;
  }

  if (importBtn) {
    importBtn.disabled =
      !isAdmin() ||
      !masterSkuPreviewReady ||
      !masterSkuPreview.some(x => x.valid && !x.exists);
  }
}

async function previewMasterSku() {
  if (!isAdmin()) {
    toast('Hanya Admin yang dapat upload Master SKU.');
    return;
  }

  const file = $('masterSkuFile')?.files?.[0];

  if (!file) {
    showMessage(
      'masterSkuMsg',
      'Pilih file Excel Master SKU terlebih dahulu.',
      true
    );
    return;
  }

  if (!window.XLSX) {
    showMessage(
      'masterSkuMsg',
      'Library Excel belum tersedia.',
      true
    );
    return;
  }

  const btn = $('previewMasterSkuBtn');
  const originalText = btn?.textContent;

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Membaca Excel...';
    }

    masterSkuPreview = [];
    masterSkuPreviewReady = false;

    showMessage('masterSkuMsg', 'Sedang membaca file Excel...');

    await loadSkuMaster();

    const buffer = await file.arrayBuffer();

    const workbook = XLSX.read(buffer, {
      type: 'array',
      cellDates: false
    });

    const sheetName = workbook.SheetNames[0];

    if (!sheetName) {
      throw new Error('Sheet Excel tidak ditemukan.');
    }

    const rawRows = XLSX.utils.sheet_to_json(
      workbook.Sheets[sheetName],
      {
        header: 1,
        defval: '',
        raw: false,
        blankrows: false
      }
    );

    if (!rawRows.length) {
      throw new Error('File Excel tidak memiliki data.');
    }

    let headerIndex = -1;
    let columnIndexes = null;

    for (let i = 0; i < rawRows.length; i++) {
      const found = getMasterSkuColumnIndexes(rawRows[i]);

      if (found.sku >= 0 && found.description >= 0) {
        headerIndex = i;
        columnIndexes = found;
        break;
      }
    }

    if (headerIndex < 0) {
      throw new Error(
        'Header tidak ditemukan. Gunakan kolom PART NO / SKU dan DESCRIPTION.'
      );
    }

    const seen = new Set();

    const existingSet = new Set(
      skuMasterRows.map(x => normalizeSku(x.part_no))
    );

    for (let i = headerIndex + 1; i < rawRows.length; i++) {
      const row = rawRows[i];

      if (!row || !row.some(v => String(v ?? '').trim() !== '')) {
        continue;
      }

      const partNo = String(
        row[columnIndexes.sku] ?? ''
      ).trim();

      const description = String(
        row[columnIndexes.description] ?? ''
      ).trim();

      const key = normalizeSku(partNo);

      let error = '';

      if (!partNo) {
        error = 'SKU kosong';
      } else if (!description) {
        error = 'Description kosong';
      } else if (seen.has(key)) {
        error = 'Duplikat dalam file Excel';
      }

      seen.add(key);

      masterSkuPreview.push({
        part_no: partNo,
        description,
        valid: !error,
        error,
        exists: existingSet.has(key)
      });
    }

    if (!masterSkuPreview.length) {
      throw new Error('Tidak ada baris data SKU yang ditemukan.');
    }

    masterSkuPreviewReady = true;

    renderMasterSkuPreview();

    const newCount = masterSkuPreview.filter(
      x => x.valid && !x.exists
    ).length;

    showMessage(
      'masterSkuMsg',
      `Preview selesai. ${masterSkuPreview.length} baris dibaca. ${newCount} SKU baru siap diimport.`
    );

    toast('Preview Master SKU berhasil.');

  } catch (e) {
    console.error('Preview Master SKU error:', e);

    masterSkuPreview = [];
    masterSkuPreviewReady = false;

    renderMasterSkuPreview();

    showMessage(
      'masterSkuMsg',
      'Gagal membaca Excel: ' + e.message,
      true
    );

    toast('Preview Master SKU gagal: ' + e.message);

  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalText || 'Preview Excel';
    }
  }
}


/* =====================================================
   MASTER SKU - IMPORT EXCEL
   INSERT-ONLY / TIDAK RESET STOCK OPNAME
===================================================== */

async function importMasterSku() {
  if (!isAdmin()) {
    toast('Hanya Admin yang dapat melakukan import Master SKU.');
    return;
  }

  if (!masterSkuPreviewReady || !masterSkuPreview.length) {
    toast('Lakukan Preview Excel terlebih dahulu.');
    return;
  }

  const newRows = masterSkuPreview
    .filter(x => x.valid && !x.exists)
    .map(x => ({
      part_no: String(x.part_no || '').trim(),
      description: String(x.description || '').trim()
    }))
    .filter(x => x.part_no && x.description);

  if (!newRows.length) {
    toast('Tidak ada SKU baru untuk diimport.');
    return;
  }

  const invalidCount = masterSkuPreview.filter(
    x => !x.valid
  ).length;

  if (!window.confirm(
    `Import ${newRows.length} SKU baru ke Master SKU?\n\n` +
    `SKU yang sudah ada akan dilewati.\n` +
    `Baris tidak valid: ${invalidCount}.\n\n` +
    `Data Stock Opname tidak akan direset.`
  )) {
    return;
  }

  const btn = $('importMasterSkuBtn');
  const originalText = btn?.textContent;

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Mengimport Master SKU...';
    }

    showMessage(
      'masterSkuMsg',
      'Sedang menyimpan SKU baru...'
    );

    // Simpan daftar SKU yang sudah ada sebelum import
    const existingBefore = new Set(
      skuMasterRows.map(x => normalizeSku(x.part_no))
    );

    // INSERT-ONLY: SKU duplikat dilewati
    for (let i = 0; i < newRows.length; i += 500) {
      const batch = newRows.slice(i, i + 500);

      const { error } = await sb
        .from('stock_sku_master')
        .upsert(batch, {
          onConflict: 'part_no',
          ignoreDuplicates: true
        });

      if (error) throw error;
    }

    // Ambil ulang data dari Supabase
    await loadSkuMaster();

    // Hitung SKU yang benar-benar baru
    const insertedCount = skuMasterRows.filter(
      x => !existingBefore.has(normalizeSku(x.part_no))
    ).length;

    // Perbarui status Preview
    masterSkuPreview = masterSkuPreview.map(item => ({
      ...item,
      exists: skuMasterRows.some(
        x => normalizeSku(x.part_no) === normalizeSku(item.part_no)
      )
    }));

    renderMasterSkuPreview();
    renderMasterSkuList();

    showMessage(
      'masterSkuMsg',
      `Import selesai. ${insertedCount} SKU baru berhasil ditambahkan. SKU yang sudah terdaftar dilewati. Baris tidak valid: ${invalidCount}.`
    );

    toast(
      `Import selesai. ${insertedCount} SKU baru ditambahkan.`
    );

  } catch (e) {
    console.error('Import Master SKU error:', e);

    showMessage(
      'masterSkuMsg',
      'Import gagal: ' + (e.message || 'Kesalahan tidak diketahui'),
      true
    );

    toast('Import Master SKU gagal: ' + e.message);

  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalText || 'Import Master SKU';
    }

    renderMasterSkuPreview();
  }
}


/* =====================================================
   MASTER SKU - RENDER LIST JIKA TABEL TERSEDIA
===================================================== */

function renderMasterSkuList() {
  const rows = $('masterSkuRows');

  if (!rows) return;

  rows.innerHTML = skuMasterRows.map((item, index) => `
    <tr>
      <td>${index + 1}</td>
      <td><b>${esc(item.part_no)}</b></td>
      <td>${esc(item.description)}</td>
      <td>${item.created_at ? esc(localDateTime(item.created_at)) : '-'}</td>
    </tr>
  `).join('') || `
    <tr>
      <td colspan="4">Belum ada Master SKU.</td>
    </tr>
  `;
}

/* =====================================================
   NAVIGATION - TAMBAHKAN MASTER SKU
===================================================== */

const originalShowPageForMasterSku = showPage;

showPage = function(name) {
  if (name === 'masterSku' && !isAdmin()) {
    toast('Halaman Master SKU hanya dapat dibuka Admin.');
    return;
  }

  originalShowPageForMasterSku(name);

  if (name === 'masterSku') {
    loadSkuMaster()
      .then(() => {
        renderMasterSkuList();
        renderMasterSkuPreview();
      })
      .catch(e => {
        console.error('Load Master SKU error:', e);
        toast('Gagal memuat Master SKU: ' + e.message);
      });
  }
};

window.showPage = showPage;

/* =====================================================
   EVENT LISTENERS - MASTER SKU DAN ACCES
===================================================== */

if ($('previewMasterSkuBtn')) {
  $('previewMasterSkuBtn').onclick = previewMasterSku;
}

if ($('importMasterSkuBtn')) {
  $('importMasterSkuBtn').onclick = importMasterSku;
}

if ($('masterSkuFile')) {
  $('masterSkuFile').addEventListener('change', () => {
    masterSkuPreview = [];
    masterSkuPreviewReady = false;

    if ($('masterSkuPreviewRows')) {
      $('masterSkuPreviewRows').innerHTML = `
        <tr>
          <td colspan="5">Klik Preview Excel untuk melihat data.</td>
        </tr>
      `;
    }

    if ($('masterSkuPreviewInfo')) {
      $('masterSkuPreviewInfo').textContent = '';
    }

    if ($('importMasterSkuBtn')) {
      $('importMasterSkuBtn').disabled = true;
    }

    showMessage('masterSkuMsg', '');
  });
}

if ($('foundSku')) {
  $('foundSku').addEventListener('change', lookupFoundSku);

  $('foundSku').addEventListener('blur', lookupFoundSku);

  $('foundSku').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      lookupFoundSku();
    }
  });
}

/* =====================================================
   REALTIME MASTER SKU
===================================================== */

const originalSubscribeForMasterSku = subscribe;

subscribe = function() {
  if (realtimeChannel) {
    sb.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }

  realtimeChannel = sb
    .channel('stock-opname-live')

    // REALTIME STOCK COUNTS
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'stock_counts'
      },
      async () => {
        await loadAllRows();
        renderAll();
      }
    )

    // REALTIME MASTER SKU
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'stock_sku_master'
      },
      async () => {
        try {
          await loadSkuMaster();

          renderMasterSkuList();
          renderFoundItems();

          if ($('foundSku')?.value.trim()) {
            lookupFoundSku();
          }
        } catch (e) {
          console.error('Realtime Master SKU error:', e);
        }
      }
    )

    .subscribe();
};

/* =====================================================
   GLOBAL FUNCTIONS
===================================================== */

window.previewMasterSku = previewMasterSku;
window.importMasterSku = importMasterSku;
window.loadSkuMaster = loadSkuMaster;
window.lookupFoundSku = lookupFoundSku;
window.registerSkuMaster = registerSkuMaster;
window.renderMasterSkuList = renderMasterSkuList;


/* =====================================================
   TOGGLE DETAIL PROGRESS SKU
===================================================== */

function toggleSkuDetails() {
  const container = $('skuDetailPanel');
  const button = $('toggleSkuDetail');

  if (!container || !button) {
    console.error('Elemen Detail SKU tidak ditemukan.');
    return;
  }

  const isHidden = container.classList.contains('hidden');
  const total = Number(button.dataset.count || 0);

  if (isHidden) {
    container.classList.remove('hidden');
    button.textContent = '− Tutup Detail SKU';

    setTimeout(() => {
      container.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });
    }, 100);

  } else {
    container.classList.add('hidden');
    button.textContent =
      `+ Lihat Detail SKU (${num(total)})`;

    button.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });
  }
}

window.toggleSkuDetails = toggleSkuDetails;