export type TextureTier = '2k' | '4k' | '8k';

export interface Quality {
  /** Preferred texture resolution tier. */
  tier: TextureTier;
  isMobile: boolean;
  /** Cap for devicePixelRatio. */
  maxPixelRatio: number;
  /** MSAA samples for the HDR render target. */
  msaa: number;
  starCount: number;
  sphereSegments: number;
  /** Width of GPU-generated fallback textures (height is half). */
  proceduralSize: number;
  reducedMotion: boolean;
}

function gpuName(): string {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return '';
  }
}

export function detectQuality(maxTextureSize: number): Quality {
  const params = new URLSearchParams(location.search);
  const ua = navigator.userAgent;
  const isMobile =
    /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua)) || // iPadOS
    Math.min(screen.width, screen.height) < 600;

  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const cores = navigator.hardwareConcurrency ?? 4;
  const gpu = gpuName().toLowerCase();
  const software = /swiftshader|llvmpipe|software|basic render/.test(gpu);
  const integrated = /intel|uhd|iris|mali|adreno|powervr|apple gpu/.test(gpu) && !/apple m\d/.test(gpu);

  let tier: TextureTier;
  if (isMobile || software) tier = '2k';
  else if (maxTextureSize >= 8192 && mem >= 8 && cores >= 8 && !integrated) tier = '8k';
  else tier = '4k';

  const forced = params.get('quality');
  if (forced === 'low') tier = '2k';
  else if (forced === 'medium') tier = '4k';
  else if (forced === 'high' && maxTextureSize >= 8192) tier = '8k';

  const low = tier === '2k';
  return {
    tier,
    isMobile,
    maxPixelRatio: isMobile ? 2 : 2,
    msaa: low ? 0 : 4,
    starCount: low ? 6000 : 14000,
    sphereSegments: low ? 64 : 128,
    proceduralSize: low || software ? 1024 : 2048,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}
