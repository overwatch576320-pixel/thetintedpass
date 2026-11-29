import * as THREE from "three";

/**
 * THE TINTED PASS — Authentic Reference Three.js Book Engine
 * Directly ported from https://github.com/niyamax/sketchbook
 * (assets/desktop-paper-renderer-VpJA2p91.js & assets/geometry-BDyqGhND.js)
 *
 * Implements:
 * 1. 64x40 mesh resolution for physical paper bending
 * 2. Mathematical travelling fold and paper lift in Z
 * 3. Corner grab tilt based on vertical drag offset
 * 4. Two-sided paper material with shader injection (front/back on same mesh)
 * 5. Dynamic drop shadow receiver plane casting penumbra across resting page
 * 6. Hardcover contact boards (E and k)
 */

const LIGHT_DIR = Object.freeze({ x: -0.45, y: 0.65, z: 1.0 });
const RE = 0.012; // Spine hinge depression Z
const CE = 0.006; // Spine hinge tension
const HE = 0.055; // Spine hinge falloff distance
const W_CORNER = 0.007; // Very small physical radius for hardcover book (approx 2px on desktop, 1.3px on mobile)
const F_WIDTH = 64; // Horizontal segments
const ME_CORNER = 12; // Corner segments
const O_HEIGHT = 16 + ME_CORNER * 2; // 40 vertical segments
const UE_FOV = 1.35;
const F_CAM = 1.6;

/**
 * Procedural paper noise texture generator (bumpMap)
 */
function createNoiseTexture() {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  const hash = (r, s) => {
    let a = Math.imul(r + 17, 374761393) ^ Math.imul(s + 53, 668265263);
    a = Math.imul(a ^ (a >>> 13), 1274126177);
    return ((a ^ (a >>> 16)) >>> 0) / 4294967295;
  };
  for (let r = 0; r < size; r++) {
    for (let s = 0; s < size; s++) {
      const val = Math.floor(hash(s, r) * 255);
      const idx = (r * size + s) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates custom two-sided physical paper material with shader injection
 */
function createReferencePaperMaterial(frontTex, bumpTex, pageAspect = 1.414) {
  const backMapUniform = { value: frontTex };
  const faceInkUniform = { value: 1.0 };
  const bindingShadeUniform = { value: 0.1 };
  const paperFillUniform = { value: 0.45 };
  const gutterAmountUniform = { value: 0.0 };

  const mat = new THREE.MeshPhysicalMaterial({
    map: frontTex,
    side: THREE.DoubleSide,
    metalness: 0,
    roughness: 0.82,
    specularIntensity: 0.85,
    clearcoat: 0.12,
    clearcoatRoughness: 0.28,
    bumpMap: bumpTex,
    bumpScale: 0.0003,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.backMap = backMapUniform;
    shader.uniforms.faceInkAmount = faceInkUniform;
    shader.uniforms.bindingShade = bindingShadeUniform;
    shader.uniforms.paperFill = paperFillUniform;
    shader.uniforms.gutterAmount = gutterAmountUniform;
    shader.uniforms.stockMap = { value: bumpTex };

    shader.fragmentShader = `
      uniform sampler2D backMap;
      uniform sampler2D stockMap;
      uniform float faceInkAmount;
      uniform float bindingShade;
      uniform float paperFill;
      uniform float gutterAmount;
    ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      `
      vec4 frontInk = mix(texture2D(backMap, vMapUv), texture2D(map, vMapUv), faceInkAmount);
      vec4 backInk = texture2D(backMap, vec2(1.0 - vMapUv.x, vMapUv.y));
      diffuseColor *= gl_FrontFacing ? frontInk : backInk;
      float stockGrain = texture2D(stockMap, vMapUv * vec2(1.0, ${pageAspect.toFixed(4)})).r;
      diffuseColor.rgb *= 1.0 + (stockGrain - 0.5) * 0.12;
      float bindingProfile = exp(-vMapUv.x * 28.0);
      diffuseColor.rgb *= 1.0 - bindingShade * bindingProfile;
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <roughnessmap_fragment>",
      `
      #include <roughnessmap_fragment>
      roughnessFactor *= 0.92 + stockGrain * 0.16;
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
      outgoingLight = mix(outgoingLight, max(outgoingLight, diffuseColor.rgb), paperFill);
      outgoingLight *= 1.0 - gutterAmount * bindingProfile;
      #include <opaque_fragment>
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <clearcoat_normal_fragment_begin>",
      `
      #ifdef USE_CLEARCOAT
        vec3 clearcoatNormal = normalize(mix(nonPerturbedNormal, normal, 0.35));
      #endif
      `
    );
  };

  return {
    material: mat,
    back: backMapUniform,
    faceInk: faceInkUniform,
    bindingShade: bindingShadeUniform,
    paperFill: paperFillUniform,
    gutter: gutterAmountUniform,
  };
}

/**
 * Creates paper edge geometry outlining the sheet
 */
function createReferenceEdgeGeometry(meshObj, widthSeg, heightSeg, edgeColor = "#080808", edgeThickness = 0.002) {
  const rowCount = widthSeg + 1;
  const indices = [];
  for (let i = 0; i < widthSeg; i++) indices.push(i);
  for (let i = 0; i < heightSeg; i++) indices.push(i * rowCount + widthSeg);
  for (let i = widthSeg; i > 0; i--) indices.push(heightSeg * rowCount + i);
  for (let i = heightSeg; i > 0; i--) indices.push(i * rowCount);

  const geom = new THREE.BufferGeometry();
  const positions = new Float32Array(indices.length * 18);
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.MeshBasicMaterial({ color: edgeColor, side: THREE.DoubleSide });
  const edgeMesh = new THREE.Mesh(geom, mat);
  edgeMesh.frustumCulled = false;
  meshObj.mesh.add(edgeMesh);

  function update() {
    const parentPos = meshObj.geometry.attributes.position;
    const parentNorm = meshObj.geometry.attributes.normal;
    let ptr = 0;
    for (let i = 0; i < indices.length; i++) {
      const idx1 = indices[i];
      const idx2 = indices[(i + 1) % indices.length];

      const x1 = parentPos.getX(idx1), y1 = parentPos.getY(idx1), z1 = parentPos.getZ(idx1);
      const x2 = parentPos.getX(idx2), y2 = parentPos.getY(idx2), z2 = parentPos.getZ(idx2);

      const nx1 = parentNorm.getX(idx1), ny1 = parentNorm.getY(idx1), nz1 = parentNorm.getZ(idx1);
      const nx2 = parentNorm.getX(idx2), ny2 = parentNorm.getY(idx2), nz2 = parentNorm.getZ(idx2);

      positions[ptr++] = x1; positions[ptr++] = y1; positions[ptr++] = z1;
      positions[ptr++] = x2; positions[ptr++] = y2; positions[ptr++] = z2;
      positions[ptr++] = x1 - nx1 * edgeThickness; positions[ptr++] = y1 - ny1 * edgeThickness; positions[ptr++] = z1 - nz1 * edgeThickness;

      positions[ptr++] = x2; positions[ptr++] = y2; positions[ptr++] = z2;
      positions[ptr++] = x2 - nx2 * edgeThickness; positions[ptr++] = y2 - ny2 * edgeThickness; positions[ptr++] = z2 - nz2 * edgeThickness;
      positions[ptr++] = x1 - nx1 * edgeThickness; positions[ptr++] = y1 - ny1 * edgeThickness; positions[ptr++] = z1 - nz1 * edgeThickness;
    }
    geom.attributes.position.needsUpdate = true;
  }

  return {
    mesh: edgeMesh,
    geometry: geom,
    material: mat,
    update,
    dispose() {
      geom.dispose();
      mat.dispose();
      edgeMesh.removeFromParent();
    },
  };
}

/**
 * Creates the complete Three.js reference paper renderer
 */
export function createReferenceBookRenderer(container, pageWidth, pageHeight, pageTextures, edgeColor = "#080808") {
  const pageAspect = pageHeight / pageWidth;
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 2));
  renderer.setSize(pageWidth * 2 * UE_FOV, pageHeight * F_CAM);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = false;
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.style.position = "absolute";
  renderer.domElement.style.top = "0";
  renderer.domElement.style.left = "0";
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.pointerEvents = "none";
  container.appendChild(renderer.domElement);

  // Perspective Camera
  const fov = (2 * Math.atan((pageAspect * F_CAM) / (2 * 6.2)) * 180) / Math.PI;
  const aspect = (2 * pageWidth * UE_FOV) / (pageHeight * F_CAM);
  const camera = new THREE.PerspectiveCamera(fov, aspect, 1, 12);
  camera.position.set(0, 0, 6.2);

  // Scene & Group
  const scene = new THREE.Scene();
  const bookGroup = new THREE.Group();
  scene.add(bookGroup);

  // Directional Light
  const dirLight = new THREE.DirectionalLight(0xffffff, 3.6);
  dirLight.target.position.set(0, 0, 0);
  dirLight.position.set(LIGHT_DIR.x * 4, LIGHT_DIR.y * 4, LIGHT_DIR.z * 4);
  scene.add(dirLight.target, dirLight);

  const bumpTex = createNoiseTexture();

  function createPageMeshItem(isCoverContact = false) {
    const geom = new THREE.PlaneGeometry(1, pageAspect, F_WIDTH, O_HEIGHT);
    const matObj = createReferencePaperMaterial(pageTextures[0], bumpTex, pageAspect);
    const mesh = new THREE.Mesh(geom, matObj.material);
    mesh.frustumCulled = false;
    bookGroup.add(mesh);

    return {
      ...matObj,
      geometry: geom,
      mesh,
      edge: isCoverContact ? null : createReferenceEdgeGeometry({ geometry: geom, mesh }, F_WIDTH, O_HEIGHT, edgeColor, 0.002),
      cornersReady: false,
    };
  }

  const leftMesh = createPageMeshItem();
  const rightMesh = createPageMeshItem();
  const turningMesh = createPageMeshItem();
  const leftContactMesh = createPageMeshItem(true);
  const rightContactMesh = createPageMeshItem(true);

  const allMeshes = [leftMesh, rightMesh, turningMesh, leftContactMesh, rightContactMesh];

  function setItemMaterial(item, frontIndex, isCover = false, backIndex = frontIndex) {
    if (item.edge) item.edge.mesh.visible = isCover;
    item.material.map = pageTextures[frontIndex] || pageTextures[0];
    item.back.value = pageTextures[backIndex] || pageTextures[0];
    item.bindingShade.value = isCover ? 0.04 : 0.035;
    item.paperFill.value = isCover ? 0 : 0.45;
    item.gutter.value = isCover ? 0.08 : 0.16;
    item.material.roughness = isCover ? 0.98 : 0.82;
    item.material.specularIntensity = isCover ? 0.25 : 0.85;

    const clearcoatVal = isCover ? 0 : 0.12;
    if (!!item.material.clearcoat !== !!clearcoatVal) {
      item.material.needsUpdate = true;
    }
    item.material.clearcoat = clearcoatVal;
  }

  // Exact mathematical page vertex deformation from reference
  function updatePaperGeometry(item, side, progress = 0, isCover = false, grabOffset = 0, scaleX = 1, scaleY = 1) {
    const pos = item.geometry.attributes.position;
    const uv = item.geometry.attributes.uv;

    if (!item.cornersReady) {
      const oRatio = ME_CORNER / O_HEIGHT;
      const uRatio = W_CORNER / pageAspect;
      const vFunc = (g) => uRatio * (1 - Math.cos((g * Math.PI) / 2));
      for (let g = 0; g < uv.count; g++) {
        const c = 1 - Math.floor(g / (F_WIDTH + 1)) / O_HEIGHT;
        uv.setY(
          g,
          c <= oRatio
            ? vFunc(c / oRatio)
            : c >= 1 - oRatio
            ? 1 - vFunc((1 - c) / oRatio)
            : uRatio + ((c - oRatio) / (1 - 2 * oRatio)) * (1 - 2 * uRatio)
        );
      }
      uv.needsUpdate = true;
      item.cornersReady = true;
    }

    for (let o = 0; o < pos.count; o++) {
      const U = uv.getX(o);
      const V = uv.getY(o);
      const g = (V - 0.5) * pageAspect * scaleX;
      const c = W_CORNER * scaleX;
      const se = Math.max(0, Math.abs(g) - ((pageAspect * scaleX) / 2 - c));
      const xe = c - Math.sqrt(Math.max(0, c * c - se * se));
      const x = U * (scaleX - xe);
      const ae = Math.exp(-x / HE);
      const Pe = g * (1 - (2 * CE * ae) / (pageAspect * scaleX));

      // Travelling curved fold calculation with grab tilt
      const W = THREE.MathUtils.clamp(
        progress + (isCover ? 0 : grabOffset * 0.065 * (V - 0.5) * 2 * Math.sin(Math.PI * progress)),
        0,
        1
      );
      const X = Math.PI * W;
      const ie = isCover ? 0 : 0.58 * Math.sin(Math.PI * W);
      const y = -2 * ie;
      const N = X + ie;
      const Se = Math.abs(y) < 1e-5 ? x * Math.cos(X) : (Math.sin(N + y * x) - Math.sin(N)) / y;
      const ye = Math.abs(y) < 1e-5 ? x * Math.sin(X) : (Math.cos(N) - Math.cos(N + y * x)) / y;
      const we = isCover ? 0 : 0.022 * (1 - Math.exp(-x / 0.06)) * Math.exp(-x / 0.22);

      pos.setXYZ(o, side * Se, Pe, ye - RE * ae + we * Math.pow(Math.cos(Math.PI * W), 2) * scaleY);
    }

    pos.needsUpdate = true;
    item.geometry.computeVertexNormals();
    if (item.edge && item.edge.mesh.visible) {
      item.edge.update();
    }
  }

  // Initialize cover contact boards
  for (const item of [leftContactMesh, rightContactMesh]) {
    setItemMaterial(item, 0, true);
    item.mesh.position.z = -0.022;
    item.material.transparent = true;
    item.material.depthWrite = false;
  }
  updatePaperGeometry(leftContactMesh, -1, 0, true, 0, 1.012);
  updatePaperGeometry(rightContactMesh, 1, 0, true, 0, 1.012);

  leftMesh.mesh.position.z = 0.002;
  rightMesh.mesh.position.z = 0.002;
  turningMesh.mesh.position.z = 0.004;

  // Drop Shadow Receiver Plane with custom vertex & fragment shaders
  const shadowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      extent: { value: 0 },
      strength: { value: 0 },
      leftPage: { value: 1 },
      rightPage: { value: 1 },
      leftZ: { value: 0 },
      rightZ: { value: 0 },
      leftSwell: { value: 1 },
      rightSwell: { value: 1 },
    },
    vertexShader: `
      varying vec2 paperUV;
      attribute float receiverSide;
      uniform float leftZ, rightZ, leftSwell, rightSwell;
      void main() {
        paperUV = uv;
        vec3 p = position;
        float u = abs(p.x);
        float rise = 0.022 * (1.0 - exp(-u / 0.06)) * exp(-u / 0.22);
        float hinge = exp(-u / ${HE});
        p.y *= 1.0 - 2.0 * ${CE} * hinge / ${pageAspect.toFixed(4)};
        p.z = (receiverSide < 0.0 ? leftZ : rightZ) - ${RE} * hinge + rise * (receiverSide < 0.0 ? leftSwell : rightSwell) + 0.0007;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 paperUV;
      uniform float extent, strength, leftPage, rightPage;
      void main() {
        float x = paperUV.x * 2.0 - 1.0;
        float e = abs(extent);
        float y = abs((paperUV.y - 0.5) * ${pageAspect.toFixed(4)});
        float cy = max(0.0, y - (${pageAspect.toFixed(4)} / 2.0 - ${W_CORNER}));
        float inset = ${W_CORNER} - sqrt(max(0.0, ${W_CORNER * W_CORNER} - cy * cy));
        if (abs(x) > 1.0 - inset) discard;
        float side = extent >= 0.0 ? step(0.0, x) * rightPage : step(x, 0.0) * leftPage;
        float penumbra = 1.0 - smoothstep(max(0.0, e - 0.1), e + 0.08, abs(x));
        float ends = smoothstep(0.0, 0.03, paperUV.y) * (1.0 - smoothstep(0.97, 1.0, paperUV.y));
        gl_FragColor = vec4(0.06, 0.06, 0.06, strength * side * penumbra * ends);
      }
    `,
  });

  const shadowGeom = new THREE.PlaneGeometry(2, pageAspect, F_WIDTH * 2 + 1, 1);
  const shadowPos = shadowGeom.attributes.position;
  const shadowUV = shadowGeom.attributes.uv;
  const receiverSideArr = new Float32Array(shadowPos.count);
  for (let e = 0; e < shadowPos.count; e++) {
    const s = e % (F_WIDTH * 2 + 2);
    const a = s > F_WIDTH;
    const t = a ? (s - F_WIDTH - 1) / F_WIDTH : s / F_WIDTH - 1;
    shadowPos.setX(e, t);
    shadowUV.setX(e, (t + 1) / 2);
    receiverSideArr[e] = a ? 1 : -1;
  }
  shadowGeom.setAttribute("receiverSide", new THREE.BufferAttribute(receiverSideArr, 1));
  const shadowMesh = new THREE.Mesh(shadowGeom, shadowMat);
  bookGroup.add(shadowMesh);

  const totalSheets = Math.floor(pageTextures.length / 2);
  const totalSpreads = totalSheets;
  let lastTurnIndex = -1;
  let isDisposed = false;

  const isCoverIdx = (idx) => idx < 2 || idx >= pageTextures.length - 2;

  function applySpreadState(state) {
    bookGroup.position.x = state.center;
    leftContactMesh.mesh.visible = state.leftContact > 0;
    rightContactMesh.mesh.visible = state.rightContact > 0;
    leftContactMesh.material.opacity = state.leftContact;
    rightContactMesh.material.opacity = state.rightContact;
  }

  // 1. Show Resting Spread
  function showRest(spread, spreadState) {
    if (isDisposed) return null;
    applySpreadState(spreadState);

    turningMesh.mesh.visible = false;
    shadowMesh.visible = false;
    leftMesh.mesh.position.z = 0.002;
    rightMesh.mesh.position.z = 0.002;

    leftMesh.mesh.visible = spread !== 0;
    rightMesh.mesh.visible = spread !== totalSpreads;

    if (leftMesh.mesh.visible) {
      const idx = spread === totalSpreads ? pageTextures.length - 1 : 2 * spread - 1;
      const isCov = spread === 1 || spread === totalSpreads;
      setItemMaterial(leftMesh, idx, isCov);
      updatePaperGeometry(leftMesh, -1, 0, isCov);
    }

    if (rightMesh.mesh.visible) {
      const idx = spread === 0 ? 0 : 2 * spread;
      const isCov = spread === 0 || spread === totalSpreads - 1;
      setItemMaterial(rightMesh, idx, isCov);
      updatePaperGeometry(rightMesh, 1, 0, isCov);
    }

    lastTurnIndex = -1;
    renderer.render(scene, camera);
    return spreadState;
  }

  // 2. Show Active Page Turn
  function showTurn(lowerSpread, progress, grabOffset, spreadState) {
    if (isDisposed) return null;
    const t = THREE.MathUtils.clamp(progress, 0, 1);
    const isCov = lowerSpread === 0 || lowerSpread === totalSpreads - 1;

    if (lastTurnIndex !== lowerSpread) {
      lastTurnIndex = lowerSpread;
      leftMesh.mesh.visible = lowerSpread > 0;
      rightMesh.mesh.visible = lowerSpread < totalSpreads - 1;
      if (leftMesh.mesh.visible) {
        setItemMaterial(leftMesh, 2 * lowerSpread - 1, isCoverIdx(2 * lowerSpread - 1));
        updatePaperGeometry(leftMesh, -1, 0, lowerSpread === 1);
      }
      if (rightMesh.mesh.visible) {
        setItemMaterial(rightMesh, 2 * lowerSpread + 2, isCoverIdx(2 * lowerSpread + 2));
        updatePaperGeometry(rightMesh, 1, 0, lowerSpread === totalSpreads - 2);
      }
    }

    leftMesh.mesh.visible = lowerSpread > 0 && t < 1;
    rightMesh.mesh.visible = lowerSpread < totalSpreads - 1 && t > 0;
    leftMesh.mesh.position.z = 0.002 - 0.004 * t;
    rightMesh.mesh.position.z = 0.002 - 0.004 * (1 - t);

    const swell = (r) => {
      const m = THREE.MathUtils.clamp(r / 0.35, 0, 1);
      return m * m * (3 - 2 * m);
    };

    if (lowerSpread === 0 && rightMesh.mesh.visible && !isCoverIdx(2 * lowerSpread + 2)) {
      updatePaperGeometry(rightMesh, 1, 0, false, 0, 1, swell(t));
    }
    if (lowerSpread === totalSpreads - 1 && leftMesh.mesh.visible && !isCoverIdx(2 * lowerSpread - 1)) {
      updatePaperGeometry(leftMesh, -1, 0, false, 0, 1, swell(1 - t));
    }

    // Turning Leaf Material: Front = lowerSpread * 2, Back = lowerSpread * 2 + 1
    setItemMaterial(turningMesh, lowerSpread * 2, isCov, lowerSpread * 2 + 1);
    turningMesh.mesh.visible = true;
    turningMesh.mesh.position.z = 0.002 + 0.002 * Math.pow(Math.sin(Math.PI * t), 2);
    updatePaperGeometry(turningMesh, 1, t, isCov, grabOffset);

    applySpreadState(spreadState);

    // Dynamic drop shadow
    shadowMesh.visible = true;
    shadowMat.uniforms.extent.value = Math.cos(Math.PI * t) - LIGHT_DIR.x * Math.sin(Math.PI * t);
    shadowMat.uniforms.strength.value = 0.075 * Math.pow(Math.sin(Math.PI * t), 2);
    shadowMat.uniforms.leftZ.value = leftMesh.mesh.position.z;
    shadowMat.uniforms.rightZ.value = rightMesh.mesh.position.z;
    shadowMat.uniforms.leftSwell.value = isCoverIdx(2 * lowerSpread - 1) ? 0 : lowerSpread === totalSpreads - 1 ? swell(1 - t) : 1;
    shadowMat.uniforms.rightSwell.value = isCoverIdx(2 * lowerSpread + 2) ? 0 : lowerSpread === 0 ? swell(t) : 1;
    shadowMat.uniforms.leftPage.value = leftMesh.mesh.visible ? 1 : 0;
    shadowMat.uniforms.rightPage.value = rightMesh.mesh.visible ? 1 : 0;

    renderer.render(scene, camera);
    return spreadState;
  }

  function resize(newW, newH) {
    if (isDisposed) return;
    renderer.setSize(newW * 2 * UE_FOV, newH * F_CAM);
    camera.aspect = (2 * newW * UE_FOV) / (newH * F_CAM);
    camera.updateProjectionMatrix();
  }

  function dispose() {
    if (isDisposed) return;
    isDisposed = true;
    for (const item of allMeshes) {
      if (item.edge) item.edge.dispose();
      item.geometry.dispose();
      item.material.dispose();
    }
    shadowGeom.dispose();
    shadowMat.dispose();
    bumpTex.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }

  return {
    showRest,
    showTurn,
    resize,
    dispose,
    domElement: renderer.domElement,
  };
}
