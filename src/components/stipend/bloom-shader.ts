/**
 * The Stipend bloom: a WebGL field in the colours of the brand flower (magenta body, orange lips, blue stamen tips,
 * on black). One slow domain warp gives large petal folds; luminance, veins, fuzz and grain are layered on top.
 * Written for WebGL 1 (GLSL ES 1.0). Simplex noise by Ian McEwan / Ashima Arts (MIT).
 */
/** Uniforms and noise shared by the bloom and the gradient studies. */
export const BLOOM_PRELUDE = `precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uSeed;
uniform vec2 uSeat;      // where the bloom sits, in 0..1 of the canvas
uniform float uSize;     // bloom radius relative to canvas height
uniform vec3 uPal[6];
uniform vec3 uAccent;

vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec2 mod289(vec2 x){return x-floor(x*(1.0/289.0))*289.0;}
vec3 permute(vec3 x){return mod289(((x*34.0)+1.0)*x);}
float snoise(vec2 v){
  const vec4 C=vec4(0.211324865405187,0.366025403784439,-0.577350269189626,0.024390243902439);
  vec2 i=floor(v+dot(v,C.yy)); vec2 x0=v-i+dot(i,C.xx);
  vec2 i1=(x0.x>x0.y)?vec2(1.0,0.0):vec2(0.0,1.0);
  vec4 x12=x0.xyxy+C.xxzz; x12.xy-=i1; i=mod289(i);
  vec3 p=permute(permute(i.y+vec3(0.0,i1.y,1.0))+i.x+vec3(0.0,i1.x,1.0));
  vec3 m=max(0.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.0); m=m*m; m=m*m;
  vec3 x=2.0*fract(p*C.www)-1.0; vec3 h=abs(x)-0.5; vec3 ox=floor(x+0.5); vec3 a0=x-ox;
  m*=1.79284291400159-0.85373472095314*(a0*a0+h*h);
  vec3 g; g.x=a0.x*x0.x+h.x*x0.y; g.yz=a0.yz*x12.xz+h.yz*x12.yw;
  return 130.0*dot(m,g);
}
float fbm(vec2 p){
  float s=0.0; float a=0.6; mat2 r=mat2(0.8,-0.6,0.6,0.8);
  for(int i=0;i<3;i++){ s+=a*snoise(p); p=r*p*2.0+vec2(1.7,9.2); a*=0.4; }
  return s;
}
float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
`;

/** The bloom as functions of a pixel (`bloomInk`, `bloomField`), so other shaders can transform it. */
export const BLOOM_FIELD = `float bDist;
/** The bloom at a pixel: rgb is the petal colour, a is the silhouette mask (0 on the ground). Sets bDist. */
vec4 bloomInk(vec2 frag){
  vec2 uv=frag/uRes.y;
  vec2 seat=vec2(uSeat.x*uRes.x/uRes.y, uSeat.y);
  vec2 d=(uv-seat)/uSize;
  float t=uTime*0.045;
  vec2 s=vec2(uSeed*7.13,uSeed*3.71);

  // One slow warp gives the large petal folds.
  vec2 w=vec2(fbm(d*0.55+s+vec2(0.0,t)), fbm(d*0.55+s+vec2(5.2,1.3)-t));
  vec2 p=d+0.8*w;
  float body=fbm(p*0.85+s*1.3+vec2(t*0.6,0.0));

  // Silhouette.
  float dist=length(p*vec2(1.0,1.12))-0.22*body;
  float mask=1.0-smoothstep(0.42,1.18,dist);

  // Luminance: bright in the folds' crests, deep toward the rim.
  float lum=clamp(0.58+0.62*body-0.3*dist,0.0,1.0);
  // Fuzz: the fine hairy texture of the petals, strongest on the lit side.
  float fuzz=snoise(p*16.0+s)*0.5+snoise(p*37.0-s)*0.3;
  lum=clamp(lum+fuzz*0.07*smoothstep(0.2,0.8,lum),0.0,1.0);

  // Two hue seats, never averaged into mud: magenta body, orange lips (lower side of the bloom).
  float zone=smoothstep(-0.05,0.4,snoise(p*0.55+s+3.0)*0.8-0.55*p.y+0.15*dist);
  vec3 mag=mix(uPal[1],uPal[2],smoothstep(0.05,0.45,lum));
  mag=mix(mag,uPal[3],smoothstep(0.35,0.7,lum));
  mag=mix(mag,uPal[4],smoothstep(0.74,0.98,lum)*0.8);
  mag=mix(mag,vec3(1.0,0.82,0.9),smoothstep(0.93,1.0,lum)*0.5);
  vec3 org=mix(vec3(0.33,0.02,0.06),uPal[5],smoothstep(0.1,0.55,lum));
  org=mix(org,vec3(1.0,0.66,0.26),smoothstep(0.7,1.0,lum)*0.85);
  vec3 col=mix(mag,org,zone);

  // Petal veins: fine bright ridges following the fold.
  float ridge=pow(1.0-abs(snoise(p*1.7+s*0.7)),7.0)*0.22+pow(1.0-abs(snoise(p*4.2+s*1.9)),12.0)*0.14;
  col+=mix(uPal[4],vec3(1.0,0.75,0.4),zone)*ridge*smoothstep(0.25,0.8,lum);

  // Blue tips near the rim, like the flower's stamens.
  float tipField=snoise(p*2.4+s+9.0);
  float tip=smoothstep(0.74,0.86,tipField)*smoothstep(0.4,0.9,dist)*mask;
  vec3 blue=mix(uAccent,vec3(0.62,0.78,1.0),smoothstep(0.86,0.97,tipField));
  col=mix(col,blue,tip);

  bDist=dist;
  return vec4(col,mask);
}
/** The bloom as it is drawn: petals on the ground with a faint magenta halo, no grain. */
vec3 bloomField(vec2 frag){
  vec4 b=bloomInk(frag);
  vec3 outc=mix(uPal[0],b.rgb,b.a);
  return outc+uPal[2]*0.07*(1.0-smoothstep(0.7,2.4,bDist));
}
`;

export const BLOOM_FRAGMENT = `${BLOOM_PRELUDE}
${BLOOM_FIELD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  vec3 outc=bloomField(frag);
  float g=hash(frag+fract(uTime)*91.0)-0.5;
  gl_FragColor=vec4(outc+g*0.04,1.0);
}`;

export const BLOOM_VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}";

/** Ground, wine, magenta, hot pink, pink highlight, orange. */
export const BLOOM_PALETTE = ["#070606", "#2a0418", "#8e0b4f", "#e0177f", "#ff6fae", "#ff5a14"] as const;
export const BLOOM_ACCENT = "#2f5dff";
