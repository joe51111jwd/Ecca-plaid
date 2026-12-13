import { BLOOM_FIELD, BLOOM_PRELUDE } from "./bloom-shader";

/**
 * New art directions for the Stipend hero, shown on /stipend/directions. Each is a fragment shader for
 * `<Bloom fragment={...} />` (same uniforms). WebGL 1 (GLSL ES 1.0).
 */

const HEAD = `${BLOOM_PRELUDE}
${BLOOM_FIELD}
float grain(vec2 frag){ return (hash(frag+fract(uTime)*91.0)-0.5)*0.035; }
/** Magenta, hot pink, orange and back: the brand ramp, looped so it can run around a circle. */
vec3 ramp(float x){
  x=fract(x);
  vec3 c=mix(uPal[2],uPal[3],smoothstep(0.0,0.3,x));
  c=mix(c,uPal[5],smoothstep(0.3,0.6,x));
  return mix(c,uPal[2],smoothstep(0.65,1.0,x));
}
/** Coverage of a family of evenly spaced lines: v is the line coordinate, g its gradient length (per pixel). */
float lines(float v, float g, float halfWidth){
  float d=abs(v-floor(v+0.5))/max(g,1e-5);
  return 1.0-smoothstep(halfWidth-0.7,halfWidth+0.7,d);
}
`;

/**
 * Banknote: guilloche, the engraved line-work of currency and certificates. A woven rosette seal around the
 * headline and wave bands along the foot, every line a thread of the brand ramp. The pattern drifts slowly.
 */
export const BANKNOTE_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  float H=uRes.y;
  vec2 uv=frag/H;
  vec2 seat=vec2(uSeat.x*uRes.x/H,uSeat.y);
  vec2 d=uv-seat;
  float r=length(d);
  float th=atan(d.y,d.x);
  float t=uTime*0.04;
  vec3 col=uPal[0]+uPal[1]*0.35*(1.0-smoothstep(0.0,0.9,r));

  // Rosette: two mirrored families of wavy rings cross into a woven net.
  float sp=0.0135;
  float n=14.0;
  float env=smoothstep(0.4,0.46,r)*(1.0-smoothstep(0.86,0.92,r));
  float A=0.045*sin(3.14159*clamp((r-0.4)/0.52,0.0,1.0));
  float s1=sin(n*th+t*1.2), c1=cos(n*th+t*1.2);
  float s2=sin(n*th-t*1.2+3.14159), c2=cos(n*th-t*1.2+3.14159);
  float v1=(r-A*s1)/sp, v2=(r-A*s2)/sp;
  float g1=sqrt(1.0+pow(A*n*c1/max(r,0.01),2.0))/(sp*H);
  float g2=sqrt(1.0+pow(A*n*c2/max(r,0.01),2.0))/(sp*H);
  float l1=lines(v1,g1,0.55)*env;
  float l2=lines(v2,g2,0.55)*env;
  vec3 c1col=ramp(th/6.28318+r*0.6+t*0.3);
  vec3 c2col=mix(uPal[5],uAccent,smoothstep(0.62,0.9,r));
  float fade=1.0-0.55*smoothstep(0.55,0.9,r);
  col=mix(col,c1col,l1*0.9*fade);
  col=mix(col,c2col,l2*0.8*fade);
  // Fine inner border: an engraved ring of short radial hatching, and two rules.
  float hat=lines(th*96.0/6.28318,96.0/(6.28318*max(r,0.01)*H),0.5)*smoothstep(0.372,0.376,r)*(1.0-smoothstep(0.392,0.396,r));
  col=mix(col,uPal[4],hat*0.6);
  float rule=lines((r-0.364)/0.05,1.0/(0.05*H),0.6)+lines((r-0.404)/0.05,1.0/(0.05*H),0.6);
  col=mix(col,uPal[3],clamp(rule,0.0,1.0)*0.8*step(abs(r-0.384),0.03));

  // Wave bands along the foot, like the border of a note.
  float fy=uv.y;
  float band=smoothstep(0.0,0.02,fy)*(1.0-smoothstep(0.1,0.13,fy));
  float sp2=0.0075;
  float w1=0.022*sin(uv.x*11.0+t*3.0)+0.01*sin(uv.x*29.0-t*2.0);
  float w2=0.022*sin(uv.x*11.0+t*3.0+3.14159)+0.01*sin(uv.x*29.0-t*2.0+1.0);
  float dw1=0.022*11.0*cos(uv.x*11.0+t*3.0)+0.29*cos(uv.x*29.0-t*2.0);
  float dw2=0.022*11.0*cos(uv.x*11.0+t*3.0+3.14159)+0.29*cos(uv.x*29.0-t*2.0+1.0);
  float b1=lines((fy-w1)/sp2,sqrt(1.0+dw1*dw1)/(sp2*H),0.5)*band;
  float b2=lines((fy-w2)/sp2,sqrt(1.0+dw2*dw2)/(sp2*H),0.5)*band;
  float xa=uv.x/(uRes.x/H);
  col=mix(col,ramp(xa*0.8+0.1),b1*0.7);
  col=mix(col,mix(uPal[5],uAccent,xa),b2*0.55);

  gl_FragColor=vec4(col+grain(frag),1.0);
}`;

/**
 * Ribbon: three satin ribbons flowing across the page, twisting as they go. Magenta into orange on the face,
 * blue on the back, lit by how far each twist turns toward you.
 */
export const RIBBON_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  float H=uRes.y;
  vec2 uv=frag/H;
  float a=uRes.x/H;
  float t=uTime*0.06;
  vec3 col=uPal[0]+uPal[1]*0.3*(1.0-smoothstep(0.0,0.8,abs(uv.y-0.4)));
  for(int i=0;i<3;i++){
    float fi=float(i);
    float x=uv.x;
    float yc=0.24+fi*0.2+0.1*sin(x*1.25+t+fi*1.7)+0.045*sin(x*2.7-t*1.3+fi*2.3);
    float dyc=0.125*cos(x*1.25+t+fi*1.7)+0.1215*cos(x*2.7-t*1.3+fi*2.3);
    float tw=1.35*sin(x*(0.8+fi*0.3)+t*0.7+fi*2.1);
    float c=cos(tw);
    float W=(0.11-fi*0.022)*abs(c)+0.0025;
    float dy=(uv.y-yc)/sqrt(1.0+dyc*dyc);
    float dpx=abs(dy)*H, epx=W*H;
    // Soft shadow under each ribbon, then the ribbon.
    col*=1.0-0.45*(1.0-smoothstep(epx,epx+H*0.06,dpx));
    float m=1.0-smoothstep(epx-0.8,epx+0.8,dpx);
    float across=dy/W;
    float xa=x/a;
    vec3 front=mix(uPal[2],uPal[5],smoothstep(0.1,0.9,xa+0.25*sin(t*0.7+fi*2.0)));
    front=mix(front,uPal[3],0.35*smoothstep(0.3,0.7,sin(tw*0.5+fi)));
    vec3 back=mix(uAccent,uPal[1],0.55)*0.85;
    vec3 base=mix(front,back,0.35*(1.0-c));
    float face=pow(abs(c),0.6);
    float light=0.28+0.72*face;
    float sheen=pow(max(0.0,1.0-abs(across+0.35*sin(tw))),6.0)*face;
    vec3 rc=base*light+mix(uPal[4],vec3(1.0,0.85,0.7),xa)*sheen*0.45;
    rc*=0.94+0.06*sin(across*70.0);
    rc=mix(rc,mix(uAccent,vec3(0.62,0.78,1.0),0.3),smoothstep(0.72,0.98,abs(across))*0.85);
    col=mix(col,rc,m);
  }
  gl_FragColor=vec4(col+grain(frag),1.0);
}`;

/**
 * Reeded glass: the bloom seen through fluted glass. Each flute is a small cylinder lens that flips and stretches
 * what is behind it, with a little colour fringing, a highlight down one side and a groove between flutes.
 */
export const GLASS_FRAGMENT = `${HEAD}
void main(){
  vec2 frag=gl_FragCoord.xy;
  float fw=max(uRes.y/11.0,18.0);
  float fx=fract(frag.x/fw);
  float cx=(floor(frag.x/fw)+0.5)*fw;
  float u=fx-0.5;
  float k=-1.7;
  float sag=uRes.y*0.012*(1.0-4.0*u*u);
  vec3 col;
  col.r=bloomField(vec2(cx+u*fw*k*1.05,frag.y+sag)).r;
  col.g=bloomField(vec2(cx+u*fw*k,frag.y+sag)).g;
  col.b=bloomField(vec2(cx+u*fw*k*0.95,frag.y+sag)).b;
  col*=0.86+0.14*cos(u*3.14159);
  col+=vec3(1.0,0.9,0.95)*0.07*exp(-pow((u+0.3)/0.07,2.0));
  col+=uPal[4]*0.05*exp(-pow((u-0.36)/0.04,2.0));
  col*=0.7+0.3*smoothstep(0.0,0.018,fx)*smoothstep(1.0,0.982,fx);
  gl_FragColor=vec4(col+grain(frag),1.0);
}`;
