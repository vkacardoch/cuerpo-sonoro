// Unidades: p = píxeles / lado corto, centro en 0, y hacia arriba. sd = distancia a la silueta en esas unidades.
export const VERT = `#version 300 es
void main(){vec2 v=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(v,0.,1.);}`;

const HEAD = `#version 300 es
precision highp float;precision highp sampler2D;precision highp sampler2DArray;
out vec4 o;
uniform vec2 uRes;            // tamaño del destino
`;

const COMMON = HEAD + `
uniform sampler2D uField,uAud;
uniform vec4 uMap;            // p -> uv de video: uv = p*xy + zw
uniform float uSd;            // campo -> unidades de p
uniform float uHead,uT,uPx,uW;// cabeza de la historia, tiempo, 1px en p, grosor base
uniform vec3 uC;              // centro y radio del cuerpo
uniform vec4 uA;              // graves, medios, agudos, nivel
uniform vec4 uB;              // bombo, chasquido, pulso, respiración
uniform vec4 uV;              // voz, altura, movimiento, lados
uniform vec4 uF;              // fases acumuladas: viaje, giro, deriva, zoom
uniform vec3 uInk,uAcc,uAcc2;
const float PI=3.14159265,C=.42; // C: velocidad del sonido en pantalla
vec2 pos(){return (gl_FragCoord.xy-.5*uRes)/min(uRes.x,uRes.y);}
vec2 fuv(vec2 p){return p*uMap.xy+uMap.zw;}
float field(vec2 p){return texture(uField,fuv(p)).r*uSd;}
// lo que sonó hace s segundos: banda, nivel, bombo, oleaje
vec4 histT(float s,float b){return texture(uAud,vec2((uHead-clamp(s*60.,0.,246.)-.5)/256.,(clamp(b,0.,1.)*31.+.5)/32.));}
vec4 hist(float d,float b){return histT(d/C,b);}
// graves a los pies, agudos en la cabeza, simétrico
float bandOf(vec2 q){return abs(atan(q.x,-q.y))/PI;}
// líneas en los enteros de v, medio grosor w en píxeles; si no caben, se funden en un tono parejo
float ln(float v,float w){float f=max(fwidth(v),1e-5),a=abs(fract(v+.5)-.5)/f;return mix(1.-smoothstep(w-.5,w+.7,a),min(1.,2.*w*f),smoothstep(.22,.5,f));}
float stroke(float d,float w){return 1.-smoothstep(w-.5,w+.7,abs(d)/uPx);}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y)*2.-1.;}
`;

const MAIN = `
uniform vec3 uFront;          // transición: radio, lado (1 dentro, -1 fuera, 0 completa), brillo del frente
void main(){
  vec2 p=pos();float sd=field(p),w=1.;
  if(uFront.y!=0.){w=smoothstep(-.03,.03,(uFront.x-sd)*uFront.y);if(w<=0.){o=vec4(0);return;}}
  vec3 c=scene(p,sd)*w;
  // contorno: siempre presente, respira con la voz
  c+=uInk*stroke(sd,uW*(1.+uV.x*.9+uB.x*.7))*.95*w;
  if(uFront.y>0.)c+=uAcc*exp(-abs(uFront.x-sd)*26.)*uFront.z*step(0.,sd);
  o=vec4(c,1.);
}`;

export const SCENES = [
{ name: 'Isolíneas', src: `
// El contorno se repite hacia afuera y cada onda lleva dibujado lo que sonó cuando nació.
vec3 scene(vec2 p,float sd){
  float b=bandOf(p-uC.xy);
  if(sd<0.){
    float v=-sd/.026+uF.x*.7;
    return uAcc*ln(v,uW*.6)*(.16+.75*uA.w)*smoothstep(0.,.03,-sd);
  }
  vec4 h=hist(sd,b);
  float grow=smoothstep(0.,.16,sd),x=sd-h.a*.11*grow;
  float v=log(1.+x*2.2)/2.2/.03-uF.x;
  float l=ln(v,uW*(.5+1.1*h.g*h.r+1.2*h.b)),fall=exp(-sd*1.15);
  vec3 c=uInk*(.12+.95*h.g*(.35+.65*h.r))*fall;
  c=mix(c,mix(uAcc,uAcc2,smoothstep(.1,.9,sd))*(.35+fall),clamp(h.b*1.25+uV.x*.3*h.r*fall,0.,1.));
  return c*l;
}`},
{ name: 'Horizonte', src: `
// Un plano de cuerdas: el cuerpo las levanta como relieve y el sonido corre por ellas.
vec3 scene(vec2 p,float sd){
  vec2 q=p-uC.xy;float side=max(sd,0.),ax=sqrt(q.x*q.x+.012);
  float relief=sd<0.?.34+.66*(1.-exp(sd/.085)):.34*exp(-sd/.13);
  float d=mix(ax,side,.5),near=exp(-side*1.9);
  float b=.5-.5*cos(q.y*4.2+.6);vec4 h=hist(d,b);
  float str=sin(ax*34.-uT*7.)*h.a*.024*near;
  float amp=.05+.022*uA.x+.012*uB.z+.02*uV.x;
  float swell=.012*sin(p.x*3.1+uF.z*1.3+p.y*2.)+.01*sin(p.x*5.3-uF.z+p.y*3.7);
  float v=(p.y-relief*amp-str-swell)/.0235+uF.x*.22;
  float inside=smoothstep(.004,-.004,sd);
  float l=ln(v,uW*(.5+.9*h.r*near+.9*h.b*near));
  vec3 c=uInk*(.13+.8*h.g*near+.1*near);
  c=mix(c,uAcc,clamp(h.b*near*1.3,0.,1.));
  c=mix(c,mix(uAcc,uAcc2,.5+.5*sin(q.y*2.2+uF.z*.6))*(.42+.75*h.r),inside);
  return c*l;
}`},
{ name: 'Radial', src: `
// Espectrograma que irradia: el ángulo es la frecuencia, la distancia es el tiempo.
vec3 scene(vec2 p,float sd){
  vec2 q=p-uC.xy;
  if(sd<0.){float v=length(q)/.03+uF.x*.6;return uAcc*ln(v,uW*.6)*(.18+.8*uA.w);}
  float N=108.,r=length(q),a=(atan(q.x,-q.y)+uF.y)/(2.*PI)*N,id=floor(a+.5);
  float off=abs(sin((a-id)/N*2.*PI))*r/uPx;
  float th=id/N*2.*PI-uF.y,b=abs(mod(th+PI,2.*PI)-PI)/PI;
  vec4 h=hist(sd,b);
  float e=smoothstep(.12,.85,h.r),fall=exp(-sd*1.05);
  float w=uW*(.35+2.6*e*fall);
  float l=1.-smoothstep(w-.4,w+.8,off);
  vec3 c=uInk*(.07+e*1.05)*fall;
  c=mix(c,mix(uAcc,uAcc2,b)*(.4+fall),clamp(h.b*1.2,0.,1.)*(.35+.65*e));
  float R=uC.z*(1.12+.1*uB.z+.12*uA.x);
  return c*l+uAcc*stroke(r-R,uW*(.8+1.2*uB.z))*(.35+.6*uA.x);
}`},
{ name: 'Geometría', src: `
// Zoom infinito: la silueta se vuelve polígono; la altura de la voz decide los lados.
float poly(vec2 q,float n){float s=2.*PI/n,a=atan(q.x,q.y);return length(q)*cos(mod(a+.5*s,s)-.5*s);}
float shape(vec2 q){float n=uV.w,k=floor(n);return mix(poly(q,k),poly(q,k+1.),smoothstep(0.,1.,n-k));}
vec3 scene(vec2 p,float sd){
  vec2 q=(p-uC.xy)/uC.z;float r=max(length(q),1e-3),lr=log(r);
  float tw=.3*sin(uF.z*.6)+.16*uA.x;
  vec2 k=rot(uF.y+tw*lr)*q;
  float g=shape(k);
  if(sd<0.){float v=log(max(g,1e-3))/.2+uF.w*1.3;return uAcc*ln(v,uW*.8)*(.22+.85*uA.w)*smoothstep(.03,.2,r);}
  vec4 h=hist(sd,bandOf(p-uC.xy));
  float body=.75+sd/uC.z,m=smoothstep(.05,1.1,sd/uC.z);
  float x=log(max(mix(body,g,m),1e-3));
  float v=(x-h.a*.08*m)/.155-uF.w;
  float id=floor(v+.5+uF.w),fall=exp(-sd*.8);
  float l=ln(v,uW*(.55+.9*h.g+1.4*h.b));
  vec3 c=uInk*(.15+.9*h.g*(.4+.6*h.r))*fall;
  return mix(c,mix(uAcc,uAcc2,m)*(.4+fall),clamp(h.b*1.25,0.,1.))*l;
}`},
{ name: 'Cronos', src: `
// Cronofotografía al compás: cada eco es el cuerpo de hace una subdivisión del pulso.
uniform sampler2DArray uPast;uniform vec3 uEco; // capa, fracción, segundos por eco
vec3 scene(vec2 p,float sd){
  vec3 c=vec3(0);
  if(sd<0.)c+=uAcc*ln(-sd/.03+uF.x*.5,uW*.5)*(.08+.4*uA.w);
  float b=bandOf(p-uC.xy);
  for(int i=0;i<13;i++){
    float age=float(i)+uEco.y,s=1.+age*(.052+.012*uB.w),layer=mod(uEco.x-float(i)+32.,16.);
    vec2 q=uC.xy+(p-uC.xy)/s;
    float d=texture(uPast,vec3(fuv(q),layer)).r*uSd*s;
    vec4 h=histT(age*uEco.z,b);
    d-=h.a*.04*min(1.,age*.5);
    float f=max(fwidth(d),uPx*.5),w=uW*(.5+.9*h.g+h.b),l=1.-smoothstep(w-.5,w+.7,abs(d)/f);
    float fade=pow(max(0.,1.-age/13.),1.5)*smoothstep(0.,.6,age),acc=step(mod(layer,4.),.5);
    c+=mix(uInk*(.3+.8*h.g),mix(uAcc,uAcc2,age/13.)*1.15,acc)*l*fade;
  }
  return c;
}`},
{ name: 'Corriente', src: `
// Líneas de corriente: el sonido es viento y el cuerpo lo desvía sin que nada lo atraviese.
vec3 scene(vec2 p,float sd){
  vec2 q=p-uC.xy;
  if(sd<0.)return uAcc*ln(-sd/.024+uF.x*.6,uW*.55)*(.12+.7*uA.w)*smoothstep(0.,.03,-sd);
  float near=exp(-sd*1.6);
  vec4 h=hist(sd,bandOf(q));
  vec2 s=vec2(q.x*.95-uF.z*.55,q.y*1.15);
  float n=noise(s)+.42*noise(s*2.1+vec2(-uF.z*.35,3.7));
  float psi=q.y/(1.+.7*abs(q.y))+n*(.12+.07*uA.y)+h.a*.08*near*q.y/(abs(q.y)+.12);
  float v=psi*sd/(sd+.075)/.024;
  float id=floor(v+.5);
  // destellos que viajan por cada línea; los agudos los encienden
  float run=noise(vec2(q.x*1.7-uF.z*3.4+hash(vec2(id,3.))*19.,id*7.31)),g=mix(smoothstep(.05,.75,run),.3,smoothstep(.12,.32,fwidth(v)));
  float l=ln(v,uW*(.45+.8*g*uA.w+.8*h.b*near));
  vec3 c=uInk*(.1+g*(.32+.7*uA.w+.5*uA.z)+.4*h.g*near);
  c=mix(c,mix(uAcc,uAcc2,.5+.5*n),clamp(h.b*near*near*1.3+g*uV.x*.55,0.,1.));
  return c*l;
}`},
];
export const sceneFrag = s => COMMON + s.src + MAIN;

// campo suave: interpolación bicúbica en espacio + exponencial en tiempo. g = velocidad de salida del borde
export const FIELD = HEAD + `
uniform sampler2D uRaw,uPrev;uniform vec2 uSize;uniform float uK,uDt;
float bic(vec2 uv){vec2 t=uv*uSize-.5,f=fract(t);t-=f;
  vec2 a=f*f,b=a*f,w0=(1.-3.*f+3.*a-b)/6.,w1=(4.-6.*a+3.*b)/6.,w2=(1.+3.*f+3.*a-3.*b)/6.,w3=b/6.,s0=w0+w1,s1=w2+w3;
  vec2 p0=(t-.5+w1/s0)/uSize,p1=(t+1.5+w3/s1)/uSize;
  return (texture(uRaw,p0).r*s0.x+texture(uRaw,vec2(p1.x,p0.y)).r*s1.x)*s0.y+(texture(uRaw,vec2(p0.x,p1.y)).r*s0.x+texture(uRaw,p1).r*s1.x)*s1.y;}
void main(){vec2 uv=gl_FragCoord.xy/uRes;vec2 q=texture(uPrev,uv).rg;float n=mix(q.r,bic(uv),uK);
  float v=clamp((q.r-n)/max(uDt,.004),-2.,2.);o=vec4(n,mix(q.g,v,min(1.,uDt*14.)),0.,1.);}`;

export const COPY = HEAD + `uniform sampler2D uSrc;void main(){o=texture(uSrc,gl_FragCoord.xy/uRes);}`;

// estela: lo dibujado se aleja del cuerpo como humo y se apaga
export const TRAIL = COMMON + `
uniform sampler2D uPrev,uSrc;uniform vec3 uTr; // dt, permanencia, ganancia
void main(){
  vec2 p=pos(),uv=gl_FragCoord.xy/uRes;float e=.012,sd=field(p);
  vec2 g=vec2(field(p+vec2(e,0))-field(p-vec2(e,0)),field(p+vec2(0,e))-field(p-vec2(0,e)));g/=max(length(g),.004);
  float m=texture(uField,fuv(p)).g*uSd;
  vec2 n=vec2(noise(p*2.3+uF.z),noise(p*2.3+7.7-uF.z));
  vec2 vel=g*(.05+.2*uA.x+.25*uB.x*exp(-max(sd,0.)*2.)+.6*max(m,0.)*exp(-max(sd,0.)*6.))+n*(.035+.06*uA.y);
  if(sd<0.)vel*=.15;
  vec3 a=texture(uPrev,uv-vel*uTr.x*min(uRes.x,uRes.y)/uRes).rgb,s=texture(uSrc,uv).rgb;
  s*=1.+1.5*min(1.,abs(m)*1.5)*exp(-abs(sd)*14.);
  o=vec4(max(vec3(0),a*uTr.y+s*uTr.z-.0004),1.);
}`;

export const BLUR = HEAD + `uniform sampler2D uSrc;uniform vec2 uDir;
void main(){vec2 u=gl_FragCoord.xy/uRes;
  o=vec4(texture(uSrc,u).rgb*.227+(texture(uSrc,u+uDir*1.385).rgb+texture(uSrc,u-uDir*1.385).rgb)*.316+(texture(uSrc,u+uDir*3.231).rgb+texture(uSrc,u-uDir*3.231).rgb)*.0703,1.);}`;

export const FINAL = HEAD + `
uniform sampler2D uLines,uTrail,uBloom,uVid,uField;uniform vec4 uMap,uMix;uniform vec3 uAcc,uInk;uniform float uSeed; // estela, halo, video, oscurecer
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
void main(){
  vec2 u=gl_FragCoord.xy/uRes,p=(gl_FragCoord.xy-.5*uRes)/min(uRes.x,uRes.y);
  vec3 c=texture(uLines,u).rgb+texture(uTrail,u).rgb*uMix.x+texture(uBloom,u).rgb*uMix.y;c=max(c-.012,0.);
  if(uMix.z>0.){vec2 q=p*uMap.xy+uMap.zw;vec3 v=texture(uVid,q).rgb;float l=dot(v,vec3(.25,.62,.13)),b=smoothstep(.01,-.01,texture(uField,q).r);
    l*=l;c+=mix(uInk*.55,mix(uAcc*.8,uInk,l),b)*l*uMix.z*(.45+.9*b);}
  c*=1.-.32*dot(u-.5,u-.5)*2.;
  c=1.-exp(-c*1.55);
  c+=(hash(gl_FragCoord.xy*.37+uSeed)-.5)*(1.5/255.+.02*c);
  o=vec4(c*uMix.w,1.);
}`;
