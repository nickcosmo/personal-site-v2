// Pass 1: a slow flowing gradient drawn as phosphor dots
precision highp float;
uniform vec2 uRes;      // canvas size, device px
uniform vec2 uFade;     // where the light starts and is full (y, device px): dark behind the text
uniform float uUnit;    // size of the folds
uniform vec3 uPtr;      // pointer x, y and strength 0..1
uniform float uCell, uLens, uTime, uSpeed, uIn;
uniform vec3 uTap[3];   // tap x, y, age in seconds
uniform vec3 uInk, uBlue;

// Folds space over itself a few times, which gives silky bands instead of blobs
float flow(vec2 p,float t){
  for(int i=1;i<5;i++){float f=float(i);
    p+=.62/f*cos(f*1.35*p.yx+t*vec2(1.,-.8)*(.6+.25*f)+f*vec2(1.7,2.9));}
  return .5+.5*sin(p.x*1.7+p.y*1.2);
}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
  vec2 c=(floor(px/uCell)+.5)*uCell;             // center of this dot's cell

  // Each tap sends out a ring that pushes the picture outwards
  vec2 push=vec2(0.);float ring=0.;
  for(int i=0;i<3;i++){
    vec2 d=c-uTap[i].xy;float r=length(d),R=uTap[i].z*uLens*2.8;
    float w=exp(-pow((r-R)/(uLens*.25),2.))*exp(-uTap[i].z*1.7)*step(0.,uTap[i].z);
    push+=d/max(r,1.)*w*uCell*3.;ring+=w;
  }
  float glow=exp(-pow(distance(c,uPtr.xy)/uLens,2.)*2.2)*uPtr.z;
  vec2 bend=(c-uPtr.xy)*glow*.35;                // the bands lean away from the pointer
  float v=flow((c-push*2.+bend)/uUnit,uTime*uSpeed);
  float m=smoothstep(uFade.x,uFade.y,c.y);
  float tone=(.015+.985*pow(v,2.4))*m;

  // The pointer only warms the dots up; a slow band rolls down like a CRT refresh
  float y=c.y/uRes.y;
  float band=exp(-pow((y-fract(uTime*.09)*1.5+.25)/.09,2.));
  tone=tone*(1.+glow*.5+band*.12)+ring*.2+glow*.03;
  tone*=mix(.06,1.,smoothstep(.06,.24,y));       // keep the nav links readable
  tone*=1.-smoothstep(.6,.94,y);                 // dissolve into the page below

  // Switching on: a bright beam draws the picture from top to bottom
  float beam=uIn*1.5-y;
  tone*=step(0.,beam);
  float hot=exp(-max(beam,0.)*9.)*step(0.,beam)*(1.-uIn);
  tone+=hot*.5*max(m,.06);

  tone=clamp(tone,0.,1.);
  float rad=sqrt(tone)*uCell*.5;
  float a=(1.-smoothstep(rad-.7,rad+.7,length(px-c)))*smoothstep(.3,1.,rad);
  vec3 col=mix(uInk,uBlue,clamp(.95*(1.-tone)+glow*.3+ring*.4,0.,1.));
  gl_FragColor=vec4(col*a*(.5+.5*tone),1.);
}
