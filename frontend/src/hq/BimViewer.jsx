// BIM 3D viewer (Wave D5): minimal three.js orbit viewer over web-ifc geometry.
// Lazy-loaded (three + web-ifc never touch the main bundle — asserted in e2e
// via the build manifest). Scope: orbit/zoom, per-type visibility chips, mesh
// count. No measurements, no clash detection, no editing.
// Graceful: parse/geometry failure → metadata + download fallback, never blank.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { IfcAPI, IFCWALL, IFCSLAB, IFCCOLUMN, IFCBEAM, IFCROOF, IFCSTAIR, IFCWINDOW, IFCDOOR, IFCBUILDINGELEMENTPROXY } from 'web-ifc';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import { authorizedFetch, getToken } from '../api/index.js';
import { t, useLang, getLang } from '../i18n/index.js';
import DataState from '../components/DataState.jsx';

function typeList() {
  return [
  { flag: IFCWALL, label: t('bv.el_wall'), color: 0xd9c1a3 },
  { flag: IFCSLAB, label: t('bv.el_slab'), color: 0x9aa5b1 },
  { flag: IFCCOLUMN, label: t('bv.el_column'), color: 0xc47f5a },
  { flag: IFCBEAM, label: t('bv.el_beam'), color: 0x8a6f4d },
  { flag: IFCROOF, label: t('bv.el_roof'), color: 0x7d8ca3 },
  { flag: IFCSTAIR, label: t('bim.level'), color: 0xb0a89f },
  { flag: IFCWINDOW, label: t('bv.el_window'), color: 0x9fd4e8 },
  { flag: IFCDOOR, label: t('bv.el_door'), color: 0x6f8f6a },
  { flag: IFCBUILDINGELEMENTPROXY, label: t('bv.el_other'), color: 0xbbbbbb },
];
}

export default function BimViewer() {
  useLang(); // nhãn lớp BIM đổi theo nút [VI|EN]
  const { uploadId } = useParams();
  const mountRef = useRef(null);
  // T40: phases phân biệt loading/ready/empty/error/notfound. notfound (id xấu
  // hoặc 404) KHÔNG có nút Download — record thiếu thì không tải gì.
  const [state, setState] = useState({ phase: 'loading', meshes: 0, meta: null, error: null, downloadable: false });
  const [hidden, setHidden] = useState({});
  const sceneRef = useRef(null);

  useEffect(() => {
    const mount = mountRef.current;
    let dead = false;
    let renderer = null;
    let modelId = null;
    let api = null;
    (async () => {
      try {
        // T40: id xấu (không nguyên) là invalid ngay, không fetch.
        if (!/^\d+$/.test(String(uploadId || ''))) {
          if (!dead) setState({ phase: 'notfound', meshes: 0, meta: null, error: null, downloadable: false });
          return;
        }
        // 1. Model bytes (reuse the authenticated download endpoint).
        const fetched = await authorizedFetch(`/api/bim/models/${uploadId}/download`, { headers: { Authorization: `Bearer ${getToken()}` } });
        if (!fetched.ok) {
          // T40: 404 = record thiếu/không quyền → invalid, không Download.
          if (fetched.status === 404 && !dead) setState({ phase: 'notfound', meshes: 0, meta: null, error: null, downloadable: false });
          else if (!dead) setState({ phase: 'error', meshes: 0, meta: null, error: `${t('bim.err_download')}HTTP ${fetched.status}`, downloadable: false });
          return;
        }
        const blob = await fetched.blob();
        const data = new Uint8Array(await blob.arrayBuffer());
        // Bytes đã về — từ đây mọi lỗi parse/dựng hình vẫn giữ Download fallback.
        if (!dead) setState((s) => ({ ...s, downloadable: true }));
        // 2. Parse + tessellate (cap: skip models > practical limit with message).
        if (data.length > 50 * 1024 * 1024) throw new Error(t('bv.err_too_big'));
        api = new IfcAPI();
        // Custom locateFile: Emscripten asks for bare names ("web-ifc.wasm" /
        // "web-ifc-mt.wasm") but Vite emits a HASHED ?url asset. Answer every
        // request with our exact file (single-thread build here: the app never
        // sets Cross-Origin-Opener/Embedder-Policy, so MT is never selected).
        await api.Init(() => wasmUrl);
        modelId = api.OpenModel(data);
        // 3. Scene.
        const mount = mountRef.current;
        if (!mount || dead) return;
        const W = mount.clientWidth || 800, H = Math.max(420, window.innerHeight - 320);
        renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setSize(W, H);
        mount.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0xf2f4f7);
        sceneRef.current = scene;
        const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 2000);
        camera.position.set(14, 12, 14);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.target.set(0, 1.5, 0);
        controls.update();
        scene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 1.1));
        const sun = new THREE.DirectionalLight(0xffffff, 1.2);
        sun.position.set(20, 30, 10);
        scene.add(sun);
        const mat = (c) => new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide });
        let meshes = 0;
        const byType = {};
        for (const t of typeList()) {
          const group = new THREE.Group();
          group.name = t.label;
          try {
            api.StreamAllMeshesWithTypes(modelId, [t.flag], (flat) => {
              // geometries is an Emscripten Vector (size/get), NOT iterable.
              const n = flat.geometries.size();
              for (let gi = 0; gi < n; gi++) {
                const placed = flat.geometries.get(gi);
                const geom = api.GetGeometry(modelId, placed.geometryExpressID);
                const v = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize());
                const idx = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize());
                if (!v.length || !idx.length) continue;
                const g = new THREE.BufferGeometry();
                g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
                g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
                g.computeVertexNormals();
                const m = new THREE.Mesh(g, mat(t.color));
                m.matrixAutoUpdate = false;
                m.matrix.fromArray(placed.flatTransformation);
                group.add(m);
                meshes++;
              }
            });
          } catch { /* type unsupported by model — skip, group stays empty */ }
          byType[t.label] = group;
          scene.add(group);
        }
        sceneRef.current.userData.groups = byType;
        const tick = () => {
          if (dead) return;
          controls.update();
          renderer.render(scene, camera);
          requestAnimationFrame(tick);
        };
        tick();
        if (!dead) setState({ phase: meshes ? 'ready' : 'empty', meshes, meta: null, error: null, downloadable: true });
      } catch (e) {
        // T40: lỗi mạng (chưa có bytes) → không Download; lỗi parse → giữ fallback.
        if (!dead) setState((s) => ({ phase: 'error', meshes: 0, meta: null, error: e.message, downloadable: s.downloadable }));
      }
    })();
    return () => {
      dead = true;
      try { if (renderer) { renderer.dispose(); mount?.replaceChildren(); } } catch {}
      try { if (api != null && modelId != null) api.CloseModel(modelId); } catch {}
    };
  }, [uploadId]);

  async function downloadOriginal() {
    const r = await authorizedFetch(`/api/bim/models/${uploadId}/download`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `bim-model-${uploadId}.ifc`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  // T40: Download chỉ khi có file hợp lệ (đã tải bytes OK) — record thiếu không nút.

  // Type visibility chips (honest scope: filter by element type, not storey —
  // storey containment needs a spatial query the fixture-scale engine skips).
  useEffect(() => {
    const groups = sceneRef.current?.userData?.groups;
    if (!groups) return;
    for (const [label, g] of Object.entries(groups)) g.visible = !hidden[label];
  }, [hidden]);

  // T40: record thiếu → DataState bản địa + quay lại, KHÔNG Download.
  if (state.phase === 'notfound') {
    return (
      <div>
        <div className="page-header"><div><h1>{t('bv.h1')}</h1></div></div>
        <DataState kind="error" reason={getLang() === 'vi' ? `Mô hình #${uploadId} không tồn tại hoặc bạn không có quyền xem.` : `Model #${uploadId} not found or you lack access.`} />
        <div style={{ marginTop: 8 }}><Link className="btn btn-secondary" to="/hq/bim">{t('id.btn_back_to_list')}</Link></div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{t('bv.h1')}</h1>
          <div className="meta">
            {state.phase === 'loading' && t('bv.busy_loading')}
            {state.phase === 'ready' && `${state.meshes} meshes · ${t('bv.viewer_hint')}`}
            {state.phase === 'empty' && t('bv.err_no_geometry')}
            {state.phase === 'error' && `${t('fld.err_generic')}${state.error}`}
          </div>
        </div>
        <div className="page-header-right">
          <BackButton fallbackTo="/hq/bim" label={t('id.btn_back_to_list')} testId="bim-viewer-back" />
        </div>
      </div>
      <div ref={mountRef} data-testid="bim-canvas" style={{ width: '100%', minHeight: 'min(420px, 55vh)', border: '1px solid var(--c-border)', borderRadius: 8, overflow: 'hidden' }} />
      {state.phase === 'ready' && (
        <div className="filter-bar" style={{ marginTop: 8 }}>
          {/* Tham số không tên `t` — xem scripts/check-i18n-shadow.mjs */}
          {typeList().map((type) => (
            <button key={type.label} className={hidden[type.label] ? 'btn btn-secondary' : 'btn'}
              style={{ fontSize: 12, padding: '5px 10px' }}
              onClick={() => setHidden(h => ({ ...h, [type.label]: !h[type.label] }))}>
              {type.label}
            </button>
          ))}
        </div>
      )}
      {(state.phase === 'empty' || state.phase === 'error') && state.downloadable && (
        <div className="empty" style={{ marginTop: 8 }}>
          {(state.meta?.storeys || []).length > 0
            ? `Metadata: ${(state.meta.storeys || []).map(s => s.name).join(', ')} · ${state.meta.space_count ?? 0} spaces`
            : t('bv.err_metadata')}{' '}
          <button className="btn btn-secondary" data-testid="bim-download-fallback" onClick={() => downloadOriginal().catch((e) => setState((s) => ({ ...s, error: `${t('bim.err_download')}${e.message}` })))}>{t('bv.btn_download')}</button>
        </div>
      )}
      {state.phase === 'error' && !state.downloadable && (
        <div className="empty" style={{ marginTop: 8 }}>
          <DataState kind="error" reason={state.error} />
        </div>
      )}
    </div>
  );
}
