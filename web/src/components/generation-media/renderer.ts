import { cubicBezier } from "motion";

type Fit = "contain" | "cover" | "fill";
type Options = { dark: boolean; reduced: boolean; paused: boolean; fit: Fit; startedAt: number };
type Surface = Options & {
    canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; width: number; height: number;
    visible: boolean; dirty: boolean; clock: number; last: number; shade: number;
    image?: HTMLImageElement; texture?: WebGLTexture; patternTexture?: WebGLTexture; columns: number; rows: number; arrival?: number; fast: boolean;
    done: boolean; begin?: () => void; finish: () => void;
};

const surfaces = new Set<Surface>();
const ease = cubicBezier(0.16, 1, 0.3, 1);
const pitch = 20;
let frame = 0;
let gpu: ReturnType<typeof createGPU> | undefined;
let gpuUnavailable = false;
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const smooth = (a: number, b: number, n: number) => { const x = clamp((n - a) / (b - a)); return x * x * (3 - 2 * x); };

const vertex = `#version 300 es
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// The noise pass runs once per dot. The full resolution pass only samples this texture.
const pattern = `#version 300 es
precision highp float;
uniform vec2 size, grid;
uniform float clock;
out vec4 color;
float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
        mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
void main() {
    vec2 p = (gl_FragCoord.xy - grid*0.5)*20.0 + size*0.5;
    vec3 q = vec3(p / 180.0, clock * 0.32);
    float n = 0.0, amplitude = 0.533333;
    for (int i=0; i<4; i++) { n += noise(q) * amplitude; q *= 2.0; amplitude *= 0.5; }
    color = vec4(smoothstep(0.28,0.74,n), n, 0.0, 1.0);
}`;

const composite = `#version 300 es
precision highp float;
uniform sampler2D dots, picture;
uniform vec2 size, grid, imageSize;
uniform float density, clock, dark, entrance, progress, hasImage, simple, fit;
out vec4 color;
const float PI = 3.14159265359;
vec2 imageUV(vec2 p) {
    vec2 display = size;
    if (fit < 1.5) {
        float scale = fit < 0.5 ? min(size.x/imageSize.x,size.y/imageSize.y) : max(size.x/imageSize.x,size.y/imageSize.y);
        display = imageSize*scale;
    }
    return (p-size*0.5)/display+0.5;
}
vec3 readImage(vec2 p, vec2 move, float blur) {
    vec2 center = size*0.5;
    float zoom = 1.0 + 0.08*(1.0-progress)*(1.0-simple);
    vec2 base = center + (p-center)/zoom;
    return vec3(textureLod(picture,imageUV(base+move*1.3),blur).r,
        textureLod(picture,imageUV(base+move),blur).g,
        textureLod(picture,imageUV(base+move*0.7),blur).b);
}
void main() {
    vec2 p = gl_FragCoord.xy/density;
    vec2 origin = (size-grid*20.0)*0.5;
    vec2 cell = floor((p-origin)/20.0), center = origin+(cell+0.5)*20.0;
    vec2 local = p-center;
    vec2 value = texelFetch(dots,ivec2(clamp(cell,vec2(0),grid-1.0)),0).rg;
    float v = value.r;
    vec2 edgeVector = max(abs(p-size*0.5)-(size*0.5-12.0),0.0);
    float edge = max(0.0,12.0-length(edgeVector));
    if (edgeVector == vec2(0)) edge = min(min(p.x,size.x-p.x),min(p.y,size.y-p.y));
    float vignette = 0.45+0.55*smoothstep(8.0,72.0,edge);
    float radius = mix(0.55,3.0,v);
    float ink = (1.0-smoothstep(radius-0.65,radius+0.65,length(local)))*mix(0.1,1.0,v)*vignette;
    vec3 background = mix(vec3(0.957),vec3(0.035),dark);
    vec3 dotColor = mix(vec3(0.11),vec3(0.95),dark);
    vec3 waiting = mix(background,dotColor,ink*entrance);
    float halo = 0.0;
    if (dark > 0.0) {
        for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) {
            vec2 neighbor = cell+vec2(x,y);
            if (any(lessThan(neighbor,vec2(0))) || any(greaterThanEqual(neighbor,grid))) continue;
            float lit = texelFetch(dots,ivec2(neighbor),0).r;
            vec2 offset = local-vec2(x,y)*20.0;
            halo += exp(-dot(offset,offset)/72.0)*lit*lit;
        }
        float angle = atan(p.y-size.y*0.5,p.x-size.x*0.5);
        float outer = (exp(-edge/12.0)*0.25+exp(-edge/2.5)*0.5)*(0.65+0.35*sin(clock*2.0*PI/2.4));
        outer *= 0.5+0.5*pow(0.5+0.5*cos(2.0*(angle+clock*2.0*PI/8.0)),4.0);
        float innerDistance = (edge-6.0)/3.5;
        float inner = (exp(-innerDistance*innerDistance)*0.32+exp(-edge/22.0)*0.08)*(0.65-0.35*sin(clock*2.0*PI/3.7));
        inner *= 0.5+0.5*pow(0.5+0.5*cos(3.0*(angle-clock*2.0*PI/11.0)),4.0);
        waiting += dark*entrance*(halo*0.4*vignette*0.22+(outer+inner)*0.3*(1.0-smoothstep(0.0,0.333,progress)));
    }
    if (hasImage < 0.5) { color=vec4(waiting,1); return; }
    vec2 uv = imageUV(p);
    float inside = step(0.0,uv.x)*step(uv.x,1.0)*step(0.0,uv.y)*step(uv.y,1.0);
    if (simple > 0.5) { color=vec4(mix(waiting,mix(background,readImage(p,vec2(0),0.0),inside),progress),1); return; }
    float R = progress;
    float grow = mix(radius,10.0,smoothstep(0.0,0.5,R));
    float front = grow-length(local);
    float mask = smoothstep(-0.7,0.7,front)*smoothstep(0.0,0.07,R);
    mask = mix(mask,1.0,smoothstep(0.5,0.8,R));
    float settle = 1.0-smoothstep(0.4,0.7,R);
    vec2 inward = normalize(size*0.5-p+vec2(0.001));
    vec2 bend = inward*16.0*pow(1.0-R,0.7)*pow(1.0-clamp(edge/26.0,0.0,1.0),2.0);
    bend -= normalize(local+vec2(0.001))*8.0*exp(-pow(max(front,0.0)/14.0,2.0))*(0.33+1.34*value.g)*settle;
    float halfDiagonal = length(size)*0.5;
    float distance = length(p-size*0.5);
    float x = (distance-1.25*halfDiagonal*R)/(0.12*halfDiagonal);
    float z = 0.75*x;
    float A = smoothstep(0.0,0.08,R)*(1.0-smoothstep(0.55,1.0,R));
    bend -= inward*8.0*1.6*2.33*z*exp(-z*z)*A;
    // Halftone colour averages resolve into the full image during the second half.
    float focus = smoothstep(0.5,1.0,R);
    vec2 cellUV = abs(imageUV(center+vec2(20))-imageUV(center))*imageSize;
    float cellBlur = max(4.5,log2(max(cellUV.x,cellUV.y)));
    float blur = 4.5*(1.0-focus)*0.6;
    vec3 image = mix(readImage(center,bend,cellBlur),readImage(p,bend,blur),focus);
    float line = (1.0-smoothstep(0.0,1.15,abs(front)))*settle*mix(0.22,0.55,dark);
    image = mix(image,vec3(1),line);
    float band = clamp(x*0.5+0.5,0.0,1.0)*3.0;
    vec3 wave = band<1.0 ? mix(vec3(0.314,0.549,1),vec3(0.627,0.431,1),band)
        : band<2.0 ? mix(vec3(0.627,0.431,1),vec3(1,0.431,0.706),band-1.0)
        : mix(vec3(1,0.431,0.706),vec3(1,0.745,0.549),band-2.0);
    float glow = A*exp(-0.5*x*x);
    image = mix(image,wave,glow*0.12*(1.0-dark))+wave*glow*0.16*dark;
    color = vec4(mix(waiting,mix(background,image,inside),mask),1);
}`;

function createGPU() {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 unavailable");
    const program = (fragment: string) => {
        const result = gl.createProgram()!;
        for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
            const shader = gl.createShader(type)!;
            gl.shaderSource(shader, source); gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { const error = gl.getShaderInfoLog(shader); gl.deleteShader(shader); gl.deleteProgram(result); throw new Error(error || "Shader unavailable"); }
            gl.attachShader(result, shader); gl.deleteShader(shader);
        }
        gl.linkProgram(result);
        if (!gl.getProgramParameter(result, gl.LINK_STATUS)) { gl.deleteProgram(result); throw new Error("Shader link failed"); }
        const locations = new Map<string, WebGLUniformLocation | null>();
        return { program: result, uniform: (name: string) => { if (!locations.has(name)) locations.set(name, gl.getUniformLocation(result, name)); return locations.get(name)!; } };
    };
    const dots = program(pattern), image = program(composite);
    const framebuffer = gl.createFramebuffer()!, vao = gl.createVertexArray()!;
    let disposed = false;
    gl.bindVertexArray(vao);
    canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); if (disposed) return; gpuUnavailable = true; for (const s of surfaces) { s.dirty = true; s.texture = undefined; s.patternTexture = undefined; } wake(); });
    return {
        gl,
        prepare(width: number, height: number) { if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; } },
        draw(s: Surface, R: number, entrance: number) {
            const w = s.canvas.width, h = s.canvas.height;
            const cols = Math.ceil(s.width / pitch), count = Math.ceil(s.height / pitch);
            gl.activeTexture(gl.TEXTURE0);
            if (!s.patternTexture) {
                s.patternTexture = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, s.patternTexture);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            } else gl.bindTexture(gl.TEXTURE_2D, s.patternTexture);
            if (cols !== s.columns || count !== s.rows) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, count, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); s.columns = cols; s.rows = count; }
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.patternTexture, 0);
            gl.viewport(0, 0, cols, count); gl.useProgram(dots.program);
            gl.uniform2f(dots.uniform("size"), s.width, s.height); gl.uniform2f(dots.uniform("grid"), cols, count); gl.uniform1f(dots.uniform("clock"), s.clock);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.useProgram(image.program);
            gl.uniform2f(image.uniform("size"), s.width, s.height); gl.uniform2f(image.uniform("grid"), cols, count);
            gl.uniform2f(image.uniform("imageSize"), s.image?.naturalWidth || 1, s.image?.naturalHeight || 1);
            for (const [key, value] of Object.entries({ density: w / s.width, clock: s.clock, dark: s.shade, entrance, progress: R, hasImage: s.image ? 1 : 0, simple: s.reduced || s.fast ? 1 : 0, fit: s.fit === "contain" ? 0 : s.fit === "cover" ? 1 : 2 })) gl.uniform1f(image.uniform(key), value);
            gl.uniform1i(image.uniform("dots"), 0); gl.uniform1i(image.uniform("picture"), 1);
            gl.activeTexture(gl.TEXTURE1);
            if (s.image && !s.texture) {
                s.texture = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, s.texture);
                // Only the temporary animation texture is sized down; the original stays in the DOM.
                const limit = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
                const ratio = Math.min(1, limit / Math.max(s.image.naturalWidth, s.image.naturalHeight));
                let source: HTMLImageElement | HTMLCanvasElement = s.image;
                if (ratio < 1) { const scaled = document.createElement("canvas"); scaled.width = Math.max(1, Math.round(s.image.naturalWidth * ratio)); scaled.height = Math.max(1, Math.round(s.image.naturalHeight * ratio)); scaled.getContext("2d")!.drawImage(s.image, 0, 0, scaled.width, scaled.height); source = scaled; }
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.generateMipmap(gl.TEXTURE_2D);
            } else gl.bindTexture(gl.TEXTURE_2D, s.texture || s.patternTexture);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            s.ctx.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h);
        },
        dispose() { disposed = true; gl.deleteFramebuffer(framebuffer); gl.deleteVertexArray(vao); gl.deleteProgram(dots.program); gl.deleteProgram(image.program); gl.getExtension("WEBGL_lose_context")?.loseContext(); },
    };
}

function noise(x: number, y: number, z: number): number {
    const hash = (a: number, b: number, c: number) => { const n = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return n - Math.floor(n); };
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = smooth(0, 1, x - ix), fy = smooth(0, 1, y - iy), fz = smooth(0, 1, z - iz);
    let value = 0;
    for (let c = 0; c < 2; c++) for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) value += hash(ix + a, iy + b, iz + c) * (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (c ? fz : 1 - fz);
    return value;
}

function drawFallback(s: Surface, R: number, entrance: number) {
    const { ctx, width: w, height: h } = s;
    ctx.save(); ctx.scale(s.canvas.width / w, s.canvas.height / h);
    const shade = Math.round(244 - 235 * s.shade);
    ctx.fillStyle = `rgb(${shade} ${shade} ${shade})`; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = s.shade > 0.5 ? "#f2f2f2" : "#1c1c1c";
    const columns = Math.ceil(w / pitch), rows = Math.ceil(h / pitch);
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
        const px = (w - columns * pitch) / 2 + (x + 0.5) * pitch, py = (h - rows * pitch) / 2 + (y + 0.5) * pitch;
        let n = 0, frequency = 1, amplitude = 0.533333;
        for (let i = 0; i < 4; i++) { n += noise(px / 180 * frequency, py / 180 * frequency, s.clock * 0.32 * frequency) * amplitude; frequency *= 2; amplitude *= 0.5; }
        const v = smooth(0.28, 0.74, n);
        ctx.globalAlpha = (0.1 + 0.9 * v) * entrance * (1 - R) * (0.45 + 0.55 * smooth(8, 72, Math.min(px, py, w - px, h - py)));
        ctx.beginPath(); ctx.arc(px, py, 0.55 + 2.45 * v, 0, Math.PI * 2); ctx.fill();
    }
    if (s.image) {
        const simple = s.reduced || s.fast;
        const zoom = simple ? 1 : 1 + 0.08 * (1 - R);
        const scale = s.fit === "cover" ? Math.max(w / s.image.naturalWidth, h / s.image.naturalHeight) : Math.min(w / s.image.naturalWidth, h / s.image.naturalHeight);
        const iw = (s.fit === "fill" ? w : s.image.naturalWidth * scale) * zoom, ih = (s.fit === "fill" ? h : s.image.naturalHeight * scale) * zoom;
        ctx.globalAlpha = R; ctx.filter = simple ? "none" : `blur(${3 * (1 - R)}px)`;
        ctx.drawImage(s.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    ctx.restore();
}

function needsFrame(s: Surface) { return s.visible && s.width > 0 && s.height > 0 && !s.done && (s.dirty || s.arrival !== undefined || !s.paused && !s.reduced || Math.abs(s.shade - Number(s.dark)) > 0.001); }
function wake() { if (!frame && !document.hidden && [...surfaces].some(needsFrame)) frame = requestAnimationFrame(tick); }
function tick(now: number) {
    frame = 0;
    if (document.hidden) return;
    if (!gpu && !gpuUnavailable) { try { gpu = createGPU(); } catch { gpuUnavailable = true; } }
    const drawing = [...surfaces].filter(needsFrame);
    if (gpu && !gpuUnavailable && drawing.length) gpu.prepare(Math.max(...drawing.map((s) => s.canvas.width)), Math.max(...drawing.map((s) => s.canvas.height)));
    for (const s of surfaces) {
        if (!needsFrame(s) || !s.width || !s.height) continue;
        const dt = Math.min(64, now - s.last); s.last = now;
        if (!s.paused && !s.reduced) s.clock += dt / 1000;
        const difference = Number(s.dark) - s.shade;
        s.shade += Math.sign(difference) * Math.min(Math.abs(difference), dt / 480);
        const duration = s.reduced || s.fast ? 200 : 1600;
        if (s.arrival !== undefined && now >= s.arrival && s.begin) { const begin = s.begin; s.begin = undefined; begin(); }
        const raw = s.arrival === undefined ? 0 : clamp((now - s.arrival) / duration);
        const R = s.reduced || s.fast ? raw : ease(raw);
        const entrance = s.fast ? 0 : s.reduced ? Number(Date.now() - s.startedAt >= 300) : clamp((Date.now() - s.startedAt - 300) / 500);
        if (gpu && !gpuUnavailable) { try { gpu.draw(s, R, entrance); } catch { gpuUnavailable = true; drawFallback(s, R, entrance); } }
        else drawFallback(s, R, entrance);
        s.dirty = false;
        if (raw === 1) { s.done = true; s.finish(); }
    }
    wake();
}

function visibilityChanged() { if (document.hidden) { cancelAnimationFrame(frame); frame = 0; } for (const s of surfaces) s.last = performance.now(); wake(); }

// A single WebGL context/RAF serves all boxes. Local 2D presentation canvases retain
// normal DOM clipping, stacking and the infinite canvas's pan/zoom transforms.
export function mountGenerationEffect(canvas: HTMLCanvasElement, options: Options, finish: () => void) {
    const ctx = canvas.getContext("2d", { alpha: false })!;
    const s: Surface = { ...options, canvas, ctx, width: 0, height: 0, columns: 0, rows: 0, visible: false, dirty: true, clock: 0, last: performance.now(), shade: Number(options.dark), fast: false, done: false, finish };
    if (!surfaces.size) document.addEventListener("visibilitychange", visibilityChanged);
    surfaces.add(s);
    let entranceTimer: ReturnType<typeof setTimeout>;
    const scheduleEntrance = () => { clearTimeout(entranceTimer); entranceTimer = setTimeout(() => { s.dirty = true; wake(); }, Math.max(0, s.startedAt + 300 - Date.now())); };
    scheduleEntrance();
    const resize = new ResizeObserver(([entry]) => {
        s.width = entry.contentRect.width; s.height = entry.contentRect.height;
        const density = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.round(s.width * density)); canvas.height = Math.max(1, Math.round(s.height * density));
        s.dirty = true; wake();
    });
    resize.observe(canvas);
    const intersection = new IntersectionObserver(([entry]) => { s.visible = entry.isIntersecting; s.last = performance.now(); s.dirty = true; wake(); });
    intersection.observe(canvas);
    return {
        reset(startedAt: number, restartClock = true) { if (s.texture) gpu?.gl.deleteTexture(s.texture); s.texture = undefined; s.image = undefined; s.arrival = undefined; s.begin = undefined; s.startedAt = startedAt; if (restartClock) s.clock = 0; s.done = false; s.fast = false; s.dirty = true; scheduleEntrance(); wake(); },
        update(next: Pick<Options, "dark" | "reduced" | "paused" | "fit">) { Object.assign(s, next); if (next.reduced) s.clock = 0; s.dirty = true; wake(); },
        reveal(image: HTMLImageElement, fast: boolean, delay: number, begin: () => void) { if (s.texture) gpu?.gl.deleteTexture(s.texture); s.texture = undefined; s.image = image; s.fast = fast; s.arrival = performance.now() + (s.reduced || fast ? 0 : delay); s.begin = begin; s.dirty = true; wake(); },
        dispose() {
            clearTimeout(entranceTimer); resize.disconnect(); intersection.disconnect(); surfaces.delete(s); if (s.texture) gpu?.gl.deleteTexture(s.texture); if (s.patternTexture) gpu?.gl.deleteTexture(s.patternTexture);
            canvas.width = 1; canvas.height = 1;
            if (!surfaces.size) { cancelAnimationFrame(frame); frame = 0; document.removeEventListener("visibilitychange", visibilityChanged); gpu?.dispose(); gpu = undefined; }
        },
    };
}
