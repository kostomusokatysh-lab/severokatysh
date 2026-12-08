import * as THREE from 'three';
import { CONFIG } from './config.js';

export const isSoftwareGl = (() => {
  if (typeof document === "undefined") return false;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
})();

// =========================================================================
// === MODULE: RENDERER ===
// =========================================================================
export const ps1Uniforms = {
  enabled: { value: 1.0 },
  // В 2 раза более мягкая сетка дрожания вершин по умолчанию
  grid: { value: new THREE.Vector2(320, 180) }
};

/**
 * Применяет к материалу мягкий эффект дрожания вершин PS1 (Vertex Snapping).
 */
export function applyPS1Shader(material) {
  material.customProgramCacheKey = () => 'ps1_vertex_snap_v2';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPS1Enabled = ps1Uniforms.enabled;
    shader.uniforms.uPS1Grid = ps1Uniforms.grid;

    shader.vertexShader =
      `uniform float uPS1Enabled;\nuniform vec2 uPS1Grid;\n` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      #include <project_vertex>
      if (uPS1Enabled > 0.5 && gl_Position.w > 0.05) {
        vec4 ps1Pos = gl_Position;
        ps1Pos.xyz = gl_Position.xyz / gl_Position.w;
        ps1Pos.xy = floor(uPS1Grid * ps1Pos.xy + 0.5) / uPS1Grid;
        ps1Pos.xyz *= gl_Position.w;
        gl_Position = ps1Pos;
      }
      `
    );
  };
  return material;
}

export class PS1Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = !isSoftwareGl;
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.renderWidth = 480;
    this.renderHeight = 270;

    this.renderTarget = new THREE.WebGLRenderTarget(this.renderWidth, this.renderHeight, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true
    });

    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.postMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.renderTarget.texture },
        uResolution: { value: new THREE.Vector2(this.renderWidth, this.renderHeight) },
        uDithering: { value: 1.0 },
        uColorLevels: { value: 26.0 }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform vec2 uResolution;
        uniform float uDithering;
        uniform float uColorLevels;
        varying vec2 vUv;

        float bayer4x4(vec2 pos) {
          int x = int(mod(pos.x, 4.0));
          int y = int(mod(pos.y, 4.0));
          int idx = y * 4 + x;
          if (idx == 0) return 0.0 / 16.0;
          if (idx == 1) return 8.0 / 16.0;
          if (idx == 2) return 2.0 / 16.0;
          if (idx == 3) return 10.0 / 16.0;
          if (idx == 4) return 12.0 / 16.0;
          if (idx == 5) return 4.0 / 16.0;
          if (idx == 6) return 14.0 / 16.0;
          if (idx == 7) return 6.0 / 16.0;
          if (idx == 8) return 3.0 / 16.0;
          if (idx == 9) return 11.0 / 16.0;
          if (idx == 10) return 1.0 / 16.0;
          if (idx == 11) return 9.0 / 16.0;
          if (idx == 12) return 15.0 / 16.0;
          if (idx == 13) return 7.0 / 16.0;
          if (idx == 14) return 13.0 / 16.0;
          return 5.0 / 16.0;
        }

        void main() {
          vec3 col = texture2D(tDiffuse, vUv).rgb;
          col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
          col = mix(col, col * vec3(0.95, 0.99, 1.03), 0.35);

          if (uDithering > 0.5) {
            vec2 px = floor(vUv * uResolution);
            float dither = (bayer4x4(px) - 0.5) * (0.95 / uColorLevels);
            col = floor((col + dither) * uColorLevels + 0.5) / uColorLevels;
          }

          vec2 centered = vUv - 0.5;
          float vig = 1.0 - dot(centered, centered) * 0.42;
          col *= clamp(vig, 0.65, 1.0);

          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
      `,
      depthWrite: false,
      depthTest: false
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMaterial);
    this.postScene.add(quad);
  }

  applySettings(camera) {
    const aspect = Math.max(0.5, window.innerWidth / Math.max(1, window.innerHeight));
    let targetH = 270;
    if (CONFIG.resolutionMode === '360p') {
      targetH = 360;
    } else if (CONFIG.resolutionMode === 'native') {
      targetH = Math.min(window.innerHeight, 1080);
    }

    const targetW = Math.max(160, Math.round(targetH * aspect));
    this.renderWidth = targetW;
    this.renderHeight = Math.max(120, Math.round(targetH));

    this.renderer.setSize(this.renderWidth, this.renderHeight, false);
    this.renderTarget.setSize(this.renderWidth, this.renderHeight);

    this.postMaterial.uniforms.uResolution.value.set(this.renderWidth, this.renderHeight);
    this.postMaterial.uniforms.uDithering.value = CONFIG.dithering ? 1.0 : 0.0;

    // В 2 раза более мягкое дрожание вершин
    ps1Uniforms.enabled.value = CONFIG.vertexSnap ? 1.0 : 0.0;
    const snapH = CONFIG.resolutionMode === 'native' ? 280 : 180;
    ps1Uniforms.grid.value.set(Math.round(snapH * aspect), snapH);

    if (camera) {
      camera.aspect = aspect;
      camera.fov = CONFIG.fov;
      camera.updateProjectionMatrix();
    }
  }

  render(scene, camera) {
    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);
  }
}
