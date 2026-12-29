// Passes 2-5: shrink, then blur along uDir
precision highp float;
uniform sampler2D uTex;uniform vec2 uSize,uDir;
void main(){
  vec2 uv=gl_FragCoord.xy/uSize;vec3 s=texture2D(uTex,uv).rgb*.2;float t=.2;
  for(int i=1;i<7;i++){float f=float(i),w=.2*exp(-f*f/14.);
    s+=(texture2D(uTex,uv+uDir*f).rgb+texture2D(uTex,uv-uDir*f).rgb)*w;t+=2.*w;}
  gl_FragColor=vec4(s/t,1.);
}
