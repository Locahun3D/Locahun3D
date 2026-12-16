// ── 共通ヘルパー: 全メッシュを MeshBasicMaterial に変換 ──
function _applyMeshBasicToScene(root){
  if(!root) return;
  root.traverse(o=>{
    if(!o.isMesh) return;
    const conv=(mat)=>{
      if(!mat||mat.type==='MeshBasicMaterial') return mat;
      return new THREE.MeshBasicMaterial({
        color:mat.color?mat.color.clone():new THREE.Color(0xcccccc),
        map:mat.map||null,
        transparent:mat.transparent||false,
        opacity:(mat.opacity!=null)?mat.opacity:1,
        side:THREE.DoubleSide,
        vertexColors:mat.vertexColors||false,
      });
    };
    if(Array.isArray(o.material)) o.material=o.material.map(conv);
    else o.material=conv(o.material);
  });
}

async function restoreProject(project, opts = {}) {
  // 2026-12-16 セキュリティ: project.json の値は一覧・パネルの HTML 属性に入る。
  // 外から来た ZIP で属性を抜けてスクリプトを動かされないよう、id は整数、色は #rrggbb、座標は数だけにする。
  try{ if(project && Array.isArray(project.layers)){
    const _hex=/^#[0-9a-f]{3,8}$/i, _num=v=>{ const n=+v; return Number.isFinite(n)?n:0; };
    for(const e of project.layers){
      if(!e || typeof e!=='object') continue;
      if(typeof e.id!=='number' && !/^[\w-]{1,64}$/.test(String(e.id))) e.id=Math.floor(Math.random()*1e9);
      if(e.parentId!=null && typeof e.parentId!=='number' && !/^[\w-]{1,64}$/.test(String(e.parentId))) e.parentId=null;
      if(typeof e.type!=='string' || !/^[a-z_]{1,24}$/i.test(e.type)) e.type='folder';
      for(const k of Object.keys(e)){ if(/colou?r$/i.test(k) && !(typeof e[k]==='string' && _hex.test(e[k]))) delete e[k]; }
      // 2026-12-17 監査 V1/V2: 配列・オブジェクトの色、数値欄・ボーン名も属性に入るので型を固定する。
      for(const k of ['pathOpacity','cubeOpacity','objOpacity','lightIntensity','lightDistance','figureHeight']){ if(k in e && e[k]!=null) e[k]=_num(e[k]); }
      if('figureSelectedBone' in e && (typeof e.figureSelectedBone!=='string' || !/^[\w.-]{1,64}$/.test(e.figureSelectedBone))) delete e.figureSelectedBone;
      if('upAxis' in e && e.upAxis!=='y' && e.upAxis!=='z') delete e.upAxis;
      if('pivotSpace' in e && e.pivotSpace!=='world' && e.pivotSpace!=='local') delete e.pivotSpace;
      for(const k of ['pos','rot','size','scale']){ const v=e[k]; if(v && typeof v==='object') e[k]={x:_num(v.x),y:_num(v.y),z:_num(v.z)}; }
    }
  } }catch(_){}
  if(window.localProject || window.onlineSceneEditor)opts={...opts,strict:true};
  const localRestoreTicket=window.localProject?.beginRestore?.();
  const onlineRestoreTicket=window.onlineSceneEditor?.beginRestore?.();
  let localRestoreSucceeded=false;
  try {
  if(opts.strict){
    if(!Array.isArray(project.layers) || project.layers.some(L=>!['folder','cube','sphere','obj','splat','light','figure','event','path'].includes(L.type)))throw new Error('Unsupported project layer');
  }
  _walkRestoreSettings(project.walk);
  const walkImportEpoch=_walkBeginImport();
  try {
  // Clear scene
  for(const L of [...layers]){
    if(L.mesh) scene.remove(L.mesh);
    if(L.wireMesh) scene.remove(L.wireMesh);
  }
  layers.length=0; selectedLayerId=null;

  // Camera
  if(project.camera){
    const {pos,yaw:py,pitch:pp}=project.camera;
    camPos.set(pos.x,pos.y,pos.z);
    if(typeof py==='number') yaw=py;
    if(typeof pp==='number') pitch=pp;
    // Save as initial camera state for reset button
    _initCamPos.copy(camPos);
    _initYaw=yaw; _initPitch=pitch;
  }
  // 明示的に確定された初期視点があればそれを優先し、開いた直後の視点も揃える。
  if(project.cameraInit && project.cameraInit.pos){
    const ci=project.cameraInit;
    _initCamPos.set(ci.pos.x,ci.pos.y,ci.pos.z);
    if(typeof ci.yaw==='number') _initYaw=ci.yaw;
    if(typeof ci.pitch==='number') _initPitch=ci.pitch;
    camPos.copy(_initCamPos);
    yaw=_initYaw; pitch=_initPitch;
    if(typeof setCamRotImmediate==='function') setCamRotImmediate(_initYaw,_initPitch);
  }
  _layerNextId=project.layerNextId||100;
  if(project.projectName){
    _projectName=project.projectName;
    const pnEl=document.getElementById('tb-project-name');
    if(pnEl) pnEl.textContent=_projectName;
    document.title=_projectName+' - ロケハン3D';
  }

  const { GLTFLoader }=await import('three/addons/loaders/GLTFLoader.js');
  if(opts.strict && walkImportEpoch!==walkSetup.epoch)throw new Error('Project load was interrupted');

  for(const entry of project.layers){
    if(walkImportEpoch!==walkSetup.epoch){
      if(opts.strict)throw new Error('Project load was interrupted');
      return;
    }
    let mesh=null, wireMesh=null, rawBuffer=null;

    if(entry.type==='folder'){
      // No mesh needed
    } else if(entry.type==='cube'||entry.type==='sphere'){
      const s=entry.size||{x:1,y:1,z:1};
      const geo=entry.type==='sphere'
        ? new THREE.SphereGeometry(s.x*0.5,24,16)
        : new THREE.BoxGeometry(s.x,s.y,s.z);
      const mat=new THREE.MeshStandardMaterial({
        color:entry.cubeColor||'#ffffff', roughness:0.78, metalness:0.0,
        transparent:true,
        opacity:entry.cubeOpacity!=null?entry.cubeOpacity:0.85, side:THREE.DoubleSide,
      });
      const cm=new THREE.Mesh(geo,mat);
      cm.castShadow=true; cm.receiveShadow=true;
      const group=new THREE.Group(); group.add(cm);
      const wgeo=new THREE.EdgesGeometry(geo);
      wireMesh=new THREE.LineSegments(wgeo,new THREE.LineBasicMaterial({color:0xffffff}));
      wireMesh.visible=entry.wireframe||false;
      scene.add(wireMesh);
      mesh=group;
    } else if(entry.type==='obj'){
      const rawBuf=entry._buf
        ||(entry.rawData  ? base64ToBuf(entry.rawData)  : null)
        ||(entry.meshData ? base64ToBuf(entry.meshData) : null);
      const fileExt=(
        entry._ext
        ||entry.rawExt
        ||(entry.file ? entry.file.split('.').pop() : null)
        ||'glb'
      ).toLowerCase();

      if(rawBuf && rawBuf.byteLength > 0){
        try{
          if(fileExt==='obj'){
            const Cls = await _addonLoader('OBJLoader');
            if(!Cls) throw new Error('OBJLoader unavailable');
            const text=new TextDecoder().decode(rawBuf);
            mesh=new Cls().parse(text);
          } else if(fileExt==='fbx'){
            try{
              const Cls = await _addonLoader('FBXLoader');
              if(!Cls) throw new Error('FBXLoader unavailable');
              mesh=new Cls().parse(rawBuf);
            } catch(fe){ if(opts.strict) throw fe; console.warn('FBX fail:',entry.name,fe); mesh=new THREE.Group(); }
          } else {
            // GLB/GLTF — ensure we pass a proper ArrayBuffer copy
            const Cls = await _addonLoader('GLTFLoader');
            if(!Cls) throw new Error('GLTFLoader unavailable');
            const loader=new Cls();
            const glbBuf=(rawBuf instanceof ArrayBuffer)
              ? rawBuf.slice(0)
              : new Uint8Array(rawBuf).buffer;
            const gltf=await new Promise((res,rej)=>loader.parse(glbBuf,'',res,rej));
            mesh=gltf.scene;
          }
          _applyMeshBasicToScene(mesh);
          console.log(`[restore] obj ok: ${entry.name} (${fileExt})`);
        } catch(e){
          if(opts.strict) throw e;
          console.error(`[restore] obj fail: ${entry.name} (${fileExt})`, e);
          mesh=new THREE.Group();
        }
      } else {
        if(opts.strict) throw new Error('Model data missing: '+entry.name);
        console.warn(`[restore] obj no data: ${entry.name}`);
        mesh=new THREE.Group();
      }

    } else if(entry.type==='splat'){
      const rawBuf=entry._buf
        ||(entry.rawData ? base64ToBuf(entry.rawData) : null);
      if(rawBuf && rawBuf.byteLength > 0){
        try{
          const ext=entry._ext||entry.rawExt
            ||(entry.file ? entry.file.split('.').pop() : null)
            ||'splat';
          // Keep the decoder's owned copy independent of save/source bytes.
          const bufCopy=(rawBuf instanceof ArrayBuffer)
            ? rawBuf.slice(0)
            : new Uint8Array(rawBuf).buffer;
          const opts={...SPARK_QUALITY_OPTS};
          // Spark 2.x: explicit fileType required for blob: URLs (auto-detect
          // by extension can't see anything inside the blob URL).
          opts.fileName = entry.file || (entry.name + '.' + ext);
          {
            const _ft = _splatFileTypeFor(ext);
            if(_ft !== undefined) opts.fileType = _ft;
            else if(ext === 'rad'){
              throw new Error((window._lang==='en'?'Spark could not read this format':'Spark が認識できない形式です'));
            }
          }
          // RAD-restored-from-ZIP needs an explicit PagedSplats (same Spark
          // 2.0.0 quirk as loadSplatFile — paged:true alone strands fileBytes).
          // We have the raw buffer right here in `bufCopy`, so feed it in
          // directly instead of going through the blob: URL.
          if(ext === 'rad'){
            opts.paged = new PagedSplats({
              fileBytes: new Uint8Array(bufCopy),
              fileType: _splatFileTypeFor('rad'),
            });
            opts.lod = true;
            opts.enableLod = true;
            opts.lodScale = _radEffectiveLodScale();
            delete opts.url;
            delete opts.fileType;
            delete opts.coneFoveate;
            delete opts.behindFoveate;
            delete opts.coneFov;
            delete opts.coneFov0;
          } else {
            // RAD uses fileBytes; an unused Blob URL would retain the full payload.
            opts.url=URL.createObjectURL(new Blob([bufCopy]));
          }
          const _radTargetCount4 = (ext === 'rad') ? _parseRadHeaderCount(new Uint8Array(bufCopy)) : 0;
          mesh=new SplatMesh(opts);
          if(_radTargetCount4 > 0) mesh._radTargetCount = _radTargetCount4;
          if(entry._loadFlipped === undefined) entry._loadFlipped = (ext==='ply'||ext==='spz');
          tuneSplatMesh(mesh);
          console.log(`[restore] splat ok: ${entry.name} (${ext}, ${(rawBuf.byteLength/1024).toFixed(1)}KB)`);
        } catch(e){
          if(opts.strict) throw e;
          console.error(`[restore] splat fail: ${entry.name}`, e);
          mesh=new THREE.Group();
        }
      } else if(entry.streamUrl || (entry.streamRef==='source' && window.__l3dStreamRefUrl)){
        // streamRef（2026-09-21）: オンライン編集の保存は 3DGS 本体を埋め込まず「元のファイルを参照」とだけ書く。
        // 実際のURLはアーカイブに残さず、読み込む側（公開ビューアー／編集画面）がその場で渡す。
        // これで保存後も RAD の段階読み込みが効く。
        if(entry.streamRef==='source' && window.__l3dStreamRefUrl) entry.streamUrl=window.__l3dStreamRefUrl; // 参照はアーカイブ内のURLより優先
        // No embedded bytes, but the project recorded a streaming source URL
        // (URL-streamed RAD saved via Option-A). Re-stream from that URL,
        // mirroring loadFromURL's RAD path. Requires the URL to be reachable
        // (i.e. online) — if it 404s/CORS-fails Spark just renders nothing.
        try{
          const surl=entry.streamUrl;
          const sext=(entry.streamRef ? (entry.rawExt||'rad') : (surl.split('?')[0].split('#')[0].split('.').pop()||'rad')).toLowerCase();
          const sft=_splatFileTypeFor(sext);
          if(sext==='rad'){
            const opts={url:surl, fileType:sft, ...SPARK_QUALITY_OPTS};
            opts.lod=true; opts.enableLod=true;
            // paged:true だと Spark が内部で PagedSplats を作り直し、形式を URL の拡張子から
            // 推測する（vendor 12191行あたり）。オンライン編集の配信URLは拡張子を持たない
            // （/api/scene-edit/source?...）ので、ここで形式を明示した PagedSplats を渡す。
            opts.paged=new PagedSplats({rootUrl:surl, fileType:sft});
            // 明示した PagedSplats に任せるので、url と fileType は外す（残すと本体を丸ごと取りに行く）。
            delete opts.url; delete opts.fileType;
            opts.lodScale=_radEffectiveLodScale();
            // Same foveation strip as loadFromURL — otherwise the LoD walker
            // never splits and only the root chunk ever loads.
            delete opts.coneFoveate; delete opts.behindFoveate;
            delete opts.coneFov; delete opts.coneFov0;
            mesh=new SplatMesh(opts);
          } else {
            // Non-RAD stream URL: hand the url straight to SplatMesh.
            const opts={url:surl, ...SPARK_QUALITY_OPTS};
            if(sft!==undefined) opts.fileType=sft;
            mesh=new SplatMesh(opts);
          }
          tuneSplatMesh(mesh);
          if(entry._loadFlipped === undefined) entry._loadFlipped=(sext==='ply'||sext==='spz');
          console.log(`[restore] splat re-streaming: ${entry.name} ← ${surl}`);
        }catch(e){
          if(opts.strict) throw e;
          console.error(`[restore] splat stream-restore fail: ${entry.name}`, e);
          mesh=new THREE.Group();
        }
      } else {
        if(opts.strict) throw new Error('Splat data missing: '+entry.name);
        console.warn(`[restore] splat no data: ${entry.name}`);
        mesh=new THREE.Group();
      }
    } else if(entry.type==='light'){
      // Restore PointLight
      const lc=entry.lightColor||'#ffffff';
      const li=entry.lightIntensity!=null?entry.lightIntensity:1.5;
      const ld=entry.lightDistance!=null?entry.lightDistance:20;
      const light=new THREE.PointLight(new THREE.Color(lc),li,ld);
      light.decay = 1; // softer linear falloff
      const sphere=new THREE.Mesh(
        new THREE.SphereGeometry(0.12,8,8),
        new THREE.MeshBasicMaterial({color:new THREE.Color(lc),depthTest:false})
      );
      sphere.renderOrder=999;
      light.add(sphere);
      scene.add(light);
      mesh=light;
    } else if(entry.type==='figure'){
      const r = await window._restoreFigureFromEntry(entry);
      mesh = r.root;
      mesh.userData.__figureRig = r;
    } else if(entry.type==='event'){
      const evGroup = new THREE.Group();
      const evColor = entry.eventColor || '#ff8800';
      const ringGeo = new THREE.RingGeometry(0.35, 0.45, 32);
      const ringMat = new THREE.MeshBasicMaterial({color:new THREE.Color(evColor), side:THREE.DoubleSide, transparent:true, opacity:0.9});
      evGroup.add(new THREE.Mesh(ringGeo, ringMat));
      const circGeo = new THREE.CircleGeometry(0.34, 32);
      const c3 = new THREE.Color(evColor); c3.lerp(new THREE.Color(1,1,1), 0.3);
      const circMat = new THREE.MeshBasicMaterial({color:c3, side:THREE.DoubleSide, transparent:true, opacity:0.35});
      evGroup.add(new THREE.Mesh(circGeo, circMat));
      evGroup.add(_eventIconMesh());
      const hitGeo = new THREE.SphereGeometry(1.2, 8, 8);
      const hitMat = new THREE.MeshBasicMaterial({visible:false});
      evGroup.add(new THREE.Mesh(hitGeo, hitMat));
      evGroup.userData.isBillboard = true;
      mesh = evGroup;
    } else if(entry.type==='path'){
      mesh=_buildPathMesh(entry.pathPoints||[], entry.pathColor||'#00d0ff', entry.pathOpacity!=null?entry.pathOpacity:0.28, entry.pathLabel||'', _pathWidth(entry.pathWidth));
    }

    if(opts.strict && entry.type==='splat' && mesh?.initialized) await mesh.initialized;
    const L={
      id:entry.id, name:entry.name, type:entry.type,
      parentId:entry.parentId||null, mesh,
      visible:entry.visible!==false, expanded:entry.expanded!==false, locked:!!entry.locked,
      pos:entry.pos||{x:0,y:0,z:0}, rot:entry.rot||{x:0,y:0,z:0},
      size:entry.size||{x:1,y:1,z:1},
      scale:entry.scale||{x:1,y:1,z:1},
      wireframe:entry.wireframe||false, wireMesh:wireMesh||null,
      pivotSpace:entry.pivotSpace||'world',
    };
    // Determine actual stored extension from file path in ZIP or entry fields
    const storedExt = entry._ext
      || entry.rawExt
      || (entry.file ? entry.file.split('.').pop().toLowerCase() : null)
      || (entry.type==='splat' ? 'splat' : 'glb');
    // Cache raw buffer so re-saving works
    const rb = entry._buf
      || (entry.rawData  ? base64ToBuf(entry.rawData)  : null)
      || (entry.meshData ? base64ToBuf(entry.meshData) : null);
    if(rb){ L._rawBuffer=rb; L._rawExt=storedExt; }
    // Carry the streaming source URL (URL-streamed RAD) onto the restored
    // layer so a subsequent re-save persists it again instead of dropping it.
    if(entry.streamUrl){ L._streamUrl=entry.streamUrl; L._rawExt=entry.rawExt||L._rawExt||'rad'; }
    if(entry.streamRef==='source' && !rb) L._streamRef='source';
    if(entry.type==='splat'){
      L._isMain=entry.isMain||false;
      if(L._isMain) splatMesh=mesh; // update global splatMesh ref
      // Restore orientation flags. New saves include them explicitly.
      // Legacy saves baked the orient flip into L.rot, so default _loadFlipped
      // to false in that case to avoid double-applying.
      L._loadFlipped   = (entry._loadFlipped   !== undefined) ? !!entry._loadFlipped : false;
      L._flipAxes      = entry._flipAxes ? {...entry._flipAxes}
                       : (entry._flipped ? {x:true,y:false,z:false} : null);
      applyLayerFlipQuat(L);
    }
    if(entry.type==='cube'||entry.type==='sphere'){
      L.cubeColor=entry.cubeColor||'#ffffff';
      L.cubeOpacity=entry.cubeOpacity!=null?entry.cubeOpacity:0.85;
    } else if(entry.type==='light'){
      L.lightColor=entry.lightColor||'#ffffff';
      L.lightIntensity=entry.lightIntensity!=null?entry.lightIntensity:1.5;
      L.lightDistance=entry.lightDistance!=null?entry.lightDistance:20;
    } else if(entry.type==='obj'){
      L.objColor=entry.objColor||null;
      L.objOpacity=entry.objOpacity!=null?entry.objOpacity:1.0;
      L.objWireframe=entry.objWireframe||false;
      L.upAxis=entry.upAxis||'y';
    }
    if(entry.type==='event'){
      L.eventImage=entry.eventImage||null;
      L.eventImageName=entry.eventImageName||null;
      L.eventGuide=entry.eventGuide||null;
      L.eventColor=entry.eventColor||'#ff8800';
    }
    if(entry.type==='path'){
      L.pathPoints=entry.pathPoints?entry.pathPoints.map(p=>({...p})):[];
      L.pathLabel=entry.pathLabel||'';
      L.name=_pathLayerName(L.pathLabel,L.id);
      L.pathColor=entry.pathColor||'#00d0ff';
      L.pathWidth=_pathWidth(entry.pathWidth);
      L.pathOpacity=entry.pathOpacity!=null?entry.pathOpacity:0.28;
      L.pathLabelSprite=(mesh&&mesh.userData)?mesh.userData.pathLabelSprite:null;
    }
    if(entry.type==='figure' && mesh && mesh.userData.__figureRig){
      const fr = mesh.userData.__figureRig;
      L.figureBones        = fr.bones;
      L.figurePose         = entry.figurePose || _emptyPoseData();
      L.figureSkinColor    = entry.figureSkinColor || '#c5c0b6';
      L.figureJointColor   = entry.figureJointColor || '#ff8844';
      L.figureShowJoints   = entry.figureShowJoints !== false;
      L.figureSelectedBone = entry.figureSelectedBone || 'pelvis';
      L.figureHeight       = entry.figureHeight || FIGURE_REF_HEIGHT_CM;
      L.figureSource       = entry.figureSource || fr.source || 'procedural';
      if(L.figureShowJoints===false){
        mesh.traverse(o=>{ if(o.userData && o.userData.jointMarker) o.visible=false; });
      }
    }
    if(walkImportEpoch!==walkSetup.epoch){
      if(opts.strict)throw new Error('Project load was interrupted');
      return;
    }
    if(mesh){ scene.add(mesh); if(!L.visible) mesh.visible=false; }
    layers.push(L);
    if(L.type==='obj') window.setObjOpacity(L.id,L.objOpacity);
    if(mesh) applyLayerTransform(L.id);
    if(wireMesh){ wireMesh.position.set(L.pos.x,L.pos.y,L.pos.z); }
  }

  // Restore pushes layers directly (not via addLayer), so the per-frame
  // activity counters (_activeSplatCount / _activeBillboardCount /
  // _activeFigureCount) are never refreshed by the loop above. Without this
  // recount they stay at whatever the PREVIOUS scene left them at — e.g.
  // loading a splat-less project after a splat scene leaves
  // _activeSplatCount=1, so animate() keeps running the splat-sort / active
  // window every frame for a splat that no longer exists (and the inverse
  // skips real work). Recompute from the freshly restored `layers` array.
  if(typeof _recountLayerActivity === 'function') _recountLayerActivity();

  // ── 日照シミュの都道府県のみ復元 ──（天気・日時・ON状態は保存しない＝現状維持）
  if(project.sun && typeof project.sun==='object' && typeof project.sun.city==='string' && SUN_CITIES[project.sun.city]){
    const c=SUN_CITIES[project.sun.city];
    sun.city=project.sun.city; sun.lat=c.lat; sun.lng=c.lng; sun.tz=c.tz;
    if(typeof _sunSyncForm==='function') _sunSyncForm();
  }

  renderLayerList(); renderTransformPanel();
  _walkAutoImport(walkImportEpoch);

  // Show HUD / hide drop zone (same as normal file load)
  if(layers.filter(L=>L.type!=='folder').length>0){
    showHUD(); hideDZ();
    if(layers.some(L=>L.type==='splat')) _splatActiveUntil = performance.now() + _SPLAT_ACTIVE_MS;
    // btnFlip removed (Y-flip is in layer panel)
  }
  localRestoreSucceeded=true;
  return {layers:[...layers],epoch:walkImportEpoch};
  } catch(e) {_walkFailImport(walkImportEpoch,e);throw e;}
  } finally {
    window.localProject?.endRestore?.(localRestoreTicket,localRestoreSucceeded);
    window.onlineSceneEditor?.endRestore?.(onlineRestoreTicket,localRestoreSucceeded);
  }
}
// ══════════════════════════════════════════════════
//  英語ページから開いたとき（?lang=en）— 表示言語と注釈の英訳（2026-10-16）
//  本人指示「3DGSビュー注釈、画像も翻訳するように／画像の英訳を載せるでもいい」。
//  ?sceneTextEn=<URL> の JSON（{texts:{日本語:英語}, images:{画像キー:[{ja,en}]}}）はサイトの
//  定期処理がシーンの project.json から作る。注釈の文字は読み込み直後に英訳へ差し替え、
//  写真ピンの画像は写真の下に「写真内の文字の英訳」を添える。編集画面（onlineSceneEdit /
//  localProject）では差し替えない（英語のまま保存されるのを防ぐ）。
// ══════════════════════════════════════════════════
window._sceneImageKey=function(d){
  d=String(d||''); const s=d.length+':'+d.slice(0,8192)+d.slice(-8192);
  let h=0x811c9dc5; for(let i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,0x01000193)>>>0; }
  return h.toString(16).padStart(8,'0');
};
window._applySceneTextEn=function(){
  const m=window._sceneTextEn;
  if(!m||window._lang!=='en'||window.localProject||window.onlineSceneEditor) return 0;
  const tx=m.texts||{};
  const tr=s=>(s&&Object.prototype.hasOwnProperty.call(tx,s))?tx[s]:null;
  let n=0; // 差し替えた数（確認用）
  for(const L of layers){
    if(L.type==='event'){
      const g=tr(L.eventGuide); if(g){ L.eventGuide=g; n++; }
      const nm2=tr(L.eventImageName); if(nm2){ L.eventImageName=nm2; n++; }
    }
    if(L.type==='path'){
      const p=tr(L.pathLabel); if(p && typeof window.setPathLabel==='function'){ window.setPathLabel(L.id,p); n++; continue; }
    }
    const nm=tr(L.name); if(nm){ L.name=nm; n++; }
  }
  if(typeof renderLayerList==='function') renderLayerList();
  if(typeof markDirty==='function') markDirty(6);
  return n;
};
(function(){
  let q; try{ q=new URLSearchParams(location.search); }catch(_){ return; }
  if(q.get('lang')!=='en') return;
  // 以降に組み立てる UI が英語で作られるよう、言語だけは先に決めておく。
  window._lang='en';
  const start=()=>{ try{ applyI18n(); if(typeof _dzGuide==='function')_dzGuide(); }catch(_){} };
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start); else start();
  const src=q.get('sceneTextEn'); if(!src) return;
  // 2026-12-17 監査 V4: 自サイトの /api/scene-text-en/ だけ読む（他サイトの JSON で名前・写真を差し替えさせない）。
  try{ const su=new URL(src,location.href); if(su.origin!==location.origin || !su.pathname.startsWith('/api/scene-text-en/')) return; }catch(_){ return; }
  fetch(src,{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(j=>{
    if(!j) return; window._sceneTextEn=j; window._applySceneTextEn();
  }).catch(()=>{});
})();
{ const _restoreProjectJa=restoreProject;
  restoreProject=async function(project,opts){ const r=await _restoreProjectJa(project,opts); try{ window._applySceneTextEn(); }catch(_){} return r; }; }

