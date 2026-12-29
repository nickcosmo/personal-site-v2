// Last pass: dots + tight halo + wide haze, with a slight color fringe
precision highp float;
uniform sampler2D uTex,uNear,uFar;uniform vec2 uRes;uniform vec3 uBg,uBlue;uniform float uPx,uBloom;
void main(){
  vec2 uv=gl_FragCoord.xy/uRes,f=vec2((uv.x-.5)*2.2*uPx/uRes.x,0.);
  vec3 c=vec3(texture2D(uTex,uv-f).r,texture2D(uTex,uv).g,texture2D(uTex,uv+f).b);
  vec3 n=texture2D(uNear,uv).rgb,w=texture2D(uFar,uv).rgb;
  vec3 light=c+uBloom*(n*.4+w*mix(vec3(1.),uBlue,.75)*.85);
  float end=smoothstep(0.,.14,uv.y);             // no glow left at the lower edge
  light*=end;
  gl_FragColor=vec4(uBg+(1.-uBg)*(1.-exp(-light*1.35)),1.);
}
