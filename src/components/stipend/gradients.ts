import { BLOOM_FIELD, BLOOM_PRELUDE } from "./bloom-shader";

/**
 * Other kinds of gradient for the Stipend site, drawn in the bloom's colours with the bloom's uniforms
 * (see bloom-shader.ts), so any of them can stand in for it through `<Bloom fragment={...} />`.
 * Most start from the bloom itself and change how it is rendered (the james-taste method: transform real art, never
 * stand in blobs for it). Studies shown on /stipend/gradients. WebGL 1 (GLSL ES 1.0).
 */

const HEAD = `${BLOOM_PRELUDE}
${BLOOM_FIELD}
float grain(vec2 frag){ return (hash(frag+fract(uTime)*91.0)-0.5)*0.04; }
float bayer2(vec2 a){ a=floor(a); return fract(dot(a,vec2(0.5,a.y*0.75))); }
float bayer4(vec2 a){ return bayer2(0.5*a)*0.25+bayer2(a); }
`;

/** Petal: a polar gradient seen from above, two rings of petals shading from a wine centre to orange rims and blue tips. */
export const PETAL_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  vec2 uv=frag/uRes.y;
  vec2 seat=vec2(uSeat.x*uRes.x/uRes.y,uSeat.y);
  float t=uTime*0.04;
  vec2 d=(uv-seat)/uSize;
  d+=0.05*vec2(snoise(d*1.4+vec2(t,uSeed)),snoise(d*1.4-vec2(t,0.0)+3.0));
  float r=length(d);
  float ang=atan(d.y,d.x)+t*0.35+uSeed;
  vec3 col=uPal[0]+uPal[2]*0.08*(1.0-smoothstep(0.5,2.2,r));
  for(int L=0;L<2;L++){
    float fl=float(L);
    float n=6.0;
    float aa=ang+fl*3.14159/n;
    float k=abs(cos(aa*n*0.5));
    float edge=(1.0-fl*0.38)*(0.5+0.5*pow(k,0.7))*(1.0+0.07*snoise(vec2(aa*2.5,fl*7.0+t)));
    float rr=r/edge;
    col*=1.0-0.5*fl*(1.0-smoothstep(1.0,1.35,rr));
    float inside=1.0-smoothstep(0.97,1.01,rr);
    vec3 pc=mix(uPal[1],uPal[2],smoothstep(0.0,0.45,rr));
    pc=mix(pc,uPal[3],smoothstep(0.35,0.75,rr));
    pc=mix(pc,uPal[5],smoothstep(0.68,0.95,rr)*(0.65+0.35*snoise(vec2(aa*2.0,fl+t))));
    pc*=0.5+0.5*pow(k,0.5);
    pc+=uPal[4]*pow(k,24.0)*0.3*smoothstep(0.1,0.85,rr);
    pc+=uPal[4]*0.12*snoise(vec2(aa*40.0,rr*3.0))*smoothstep(0.2,0.9,rr);
    pc=mix(pc,mix(uAccent,vec3(0.62,0.78,1.0),0.3),smoothstep(0.9,0.985,rr)*smoothstep(0.8,1.0,k));
    col=mix(col,pc,inside);
  }
  float dots=smoothstep(0.35,0.6,snoise(d*38.0+uSeed));
  vec3 stamen=mix(uPal[5],uAccent,smoothstep(0.0,0.12,r));
  col=mix(col,stamen,dots*(1.0-smoothstep(0.07,0.15,r)));
  gl_FragColor=vec4(col+grain(frag),1.0);
}`;

/** Silk: a sheet of satin with lit folds, magenta and orange in the light and blue in the shadows. */
export const SILK_FRAGMENT = `${HEAD}
float silkH(vec2 p, float t){
  vec2 q=p+0.35*vec2(snoise(p*0.3+vec2(t*0.6,uSeed)),snoise(p*0.3-vec2(uSeed,t*0.6)));
  float h=sin(q.x*1.6+q.y*2.6+t*1.4);
  h+=0.6*sin(q.x*0.9-q.y*1.7+0.8*snoise(q*0.4+vec2(0.0,t))+t*0.9);
  h+=0.18*sin(q.x*3.7+q.y*4.1-t*0.6);
  return h;
}
void main(){
  vec2 frag=gl_FragCoord.xy;
  vec2 p=frag/uRes.y*1.6;
  float t=uTime*0.05;
  float e=0.004;
  float h=silkH(p,t);
  float hx=silkH(p+vec2(e,0.0),t)-h;
  float hy=silkH(p+vec2(0.0,e),t)-h;
  vec3 n=normalize(vec3(-hx/e*0.32,-hy/e*0.32,1.0));
  vec3 L=normalize(vec3(-0.45,0.55,0.7));
  float dif=clamp(dot(n,L),0.0,1.0);
  float spec=pow(clamp(dot(reflect(-L,n),vec3(0.0,0.0,1.0)),0.0,1.0),22.0);
  float zone=smoothstep(-0.35,0.45,snoise(p*0.22+vec2(uSeed,t*0.3))+0.6*(p.x/(uRes.x/uRes.y*1.6)-0.5));
  vec3 base=mix(uPal[2],uPal[5],zone);
  vec3 shade=mix(uPal[1]*0.6,uAccent*0.5,0.4);
  vec3 col=mix(shade,base,smoothstep(0.05,0.85,dif));
  col=mix(col,uPal[1],0.25*(1.0-dif));
  col+=mix(uPal[4],vec3(1.0,0.8,0.55),zone)*spec*0.6;
  gl_FragColor=vec4(col+grain(frag),1.0);
}`;

/** Halftone: the bloom printed as a rotated dot screen. Dot size carries the light, dot colour carries the hue. */
export const HALFTONE_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  float cell=max(uRes.y/64.0,5.0);
  float c=0.8660254; float s=0.5;
  vec2 g=vec2(c*frag.x+s*frag.y,-s*frag.x+c*frag.y)/cell;
  vec2 id=floor(g)+0.5;
  vec2 f=fract(g)-0.5;
  vec2 cp=vec2(c*id.x-s*id.y,s*id.x+c*id.y)*cell;
  vec2 uv=cp/uRes.y;
  vec2 seat=vec2(uSeat.x*uRes.x/uRes.y,uSeat.y);
  float t=uTime*0.05;
  vec2 d=(uv-seat)/uSize;
  vec2 w=vec2(fbm(d*0.6+vec2(uSeed,t)),fbm(d*0.6+vec2(5.2,1.3)-t));
  vec2 p=d+0.7*w;
  float body=fbm(p*0.9+uSeed);
  float dist=length(p)-0.2*body;
  float lum=clamp((1.0-smoothstep(0.1,1.15,dist))*(0.75+0.35*body),0.0,1.0);
  float rad=0.52*sqrt(lum);
  float aa=1.4/cell;
  float dotm=1.0-smoothstep(rad-aa,rad+aa,length(f));
  float zone=smoothstep(-0.1,0.4,snoise(p*0.6+uSeed+3.0)*0.8-0.5*p.y);
  vec3 ink=mix(mix(uPal[2],uPal[3],lum),uPal[5],zone);
  float tip=smoothstep(0.72,0.85,snoise(p*2.3+uSeed+9.0))*smoothstep(0.35,0.8,dist);
  ink=mix(ink,uAccent,tip);
  vec3 col=mix(uPal[0],ink,dotm);
  gl_FragColor=vec4(col+grain(frag)*0.5,1.0);
}`;

/** Pixel: the bloom sampled into chunky cells, ordered-dithered toward a short palette. The dither is the texture. */
export const PIXEL_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  float cell=max(floor(uRes.y/84.0),3.0);
  vec2 id=floor(frag/cell);
  vec2 c=(id+0.5)*cell;
  vec2 uv=c/uRes.y;
  c+=uRes.y*0.012*vec2(snoise(uv*3.1+uTime*0.02),snoise(uv*3.1+vec2(17.2,9.1)-uTime*0.02));
  vec3 col=bloomField(c);
  col=clamp(col+(bayer4(id)-0.5)*0.2,0.0,1.0);
  vec3 best=uPal[0]; float bd=1e6;
  for(int i=0;i<6;i++){ vec3 d=uPal[i]-col; float e=dot(d,d); if(e<bd){bd=e;best=uPal[i];} }
  vec3 da=uAccent-col; if(dot(da,da)<bd){best=uAccent;}
  vec3 dw=vec3(1.0,0.78,0.6)-col; if(dot(dw,dw)<bd){best=vec3(1.0,0.78,0.6);}
  gl_FragColor=vec4(mix(col,best,0.6),1.0);
}`;

/** Ink: the bloom as wet pigment on paper. Two-level domain warp for the wet edges, pigment pooling at the rim. */
export const INK_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  vec2 uv=frag/uRes.y;
  float t=uTime*0.01;
  vec2 q=uv+0.045*vec2(fbm(uv*3.1+uSeed+t),fbm(uv*3.1+vec2(17.2,9.1)-t));
  q+=0.018*vec2(fbm(q*7.4),fbm(q*7.4+vec2(4.3,11.8)));
  vec4 b=bloomInk(q*uRes.y);
  float m=smoothstep(0.22,0.6,b.a+0.22*fbm(uv*9.0+uSeed));
  float rim=smoothstep(0.0,0.35,m)*(1.0-smoothstep(0.35,0.9,m));
  vec3 paper=vec3(0.965,0.953,0.933);
  vec3 ink=mix(b.rgb,b.rgb*b.rgb*1.15,0.25);
  ink=mix(ink,ink*0.62,rim);
  ink=mix(ink,paper*mix(vec3(1.0),b.rgb,0.5),0.3*(1.0-m));
  vec3 col=mix(paper,ink,m);
  float tooth=snoise(frag*0.7)*0.5+0.5;
  col*=1.0-m*tooth*0.07;
  col*=1.0-0.05*hash(frag);
  gl_FragColor=vec4(col,1.0);
}`;

/** Quilt: the bloom blurred first, then pressed into rounded quilted cells, then leather grain on top. */
export const QUILT_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  float r=uRes.y*0.03;
  vec3 col=bloomField(frag)*0.36
    +(bloomField(frag+vec2(r,0.0))+bloomField(frag-vec2(r,0.0))+bloomField(frag+vec2(0.0,r))+bloomField(frag-vec2(0.0,r)))*0.16;
  float cell=uRes.y/6.0;
  vec2 f=fract(frag/cell);
  vec2 qq=abs(f-0.5)-vec2(0.5-0.03-0.17);
  float sd=length(max(qq,0.0))+min(max(qq.x,qq.y),0.0)-0.17;
  float inside=1.0-smoothstep(-0.006,0.006,sd);
  float dome=smoothstep(0.0,-0.22,sd);
  float s=(f.x+(1.0-f.y))*0.5;
  vec3 lit=col*(1.0+mix(0.34,-0.36,s));
  lit=mix(lit*0.7,lit,dome);
  lit+=vec3(1.0)*0.08*smoothstep(0.55,1.0,f.y)*inside*dome;
  col=mix(col*0.55,lit,inside);
  float n1=hash(frag)-0.5;
  float n2=hash(floor(frag*vec2(0.28,0.85)))-0.5;
  float pore=step(0.95,hash(floor(frag*0.6)+7.0));
  col+=(n1*0.1+n2*0.055)*col-pore*0.05*col;
  gl_FragColor=vec4(col,1.0);
}`;

/** Smear: the bloom pulled sideways along scanlines, with clustered pixel blocks in a few vertical bands. */
export const SMEAR_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  vec2 uv=frag/uRes.y;
  float n=fbm(uv*vec2(3.0,8.0));
  float smear=fbm(vec2(uv.y*40.0,0.2+uTime*0.015))*0.07;
  vec3 col=bloomField(frag+uRes.y*vec2(smear,n*0.012));
  float lum=dot(col,vec3(0.2126,0.7152,0.0722));
  col=max(mix(vec3(lum),col,1.12),0.0);
  float psz=uRes.y*0.011;
  vec2 gid=floor(frag/psz);
  float band=smoothstep(0.25,0.55,snoise(vec2(floor(frag.x/(psz*7.0))*0.45,uSeed)));
  float cluster=smoothstep(0.1,0.5,snoise(floor(frag/(psz*5.0))*0.35+uSeed));
  float hit=step(0.62,hash(gid+3.2))*band*cluster;
  if(hit>0.5){
    vec3 pc=bloomField((gid+0.5)*psz+uRes.y*vec2(smear,0.0))*1.15+0.02;
    col=floor(pc*7.0+0.5)/7.0;
  }
  gl_FragColor=vec4(col+grain(frag)*0.5,1.0);
}`;
