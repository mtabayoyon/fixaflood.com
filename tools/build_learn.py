#!/usr/bin/env python3
"""Build FixAFlood Learn pages.
- /learn/ (hub), /learn/share/ (submit form), /learn/watch/ (any video by ?v=slug, noindex)
- /learn/v/<slug>/ static page for every approved video (for Google), /learn/built.json manifest
- "Local pros teaching" block on city pages and an Expert badge + video on linked directory listings
- sitemap entries
Run locally or from .github/workflows/learn-build.yml (nightly). Reads only the public learn_videos view."""
import json, os, re, html, urllib.request, datetime
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = open(os.path.join(R, 'assets/config.js')).read()
SB = re.search(r'SUPABASE_URL:\s*"([^"]+)"', CFG).group(1); KEY = re.search(r'SUPABASE_KEY:\s*"([^"]+)"', CFG).group(1)
TOPICS = {"water": "Water damage", "mold": "Mold", "fire": "Fire & smoke", "plumbing": "Plumbing & leaks", "storm": "Storms & flooding", "insurance": "Insurance & claims", "prevention": "Prevention & maintenance", "pros": "For restoration pros"}
esc = lambda s: html.escape(str(s or ''), quote=True)
TODAY = datetime.date.today().isoformat()

def videos():
    req = urllib.request.Request(SB + '/rest/v1/learn_videos?select=*&order=approved_at.desc&limit=2000', headers={'apikey': KEY, 'Authorization': 'Bearer ' + KEY})
    return json.load(urllib.request.urlopen(req, timeout=60))

src = open(os.path.join(R, 'services/fire-smoke-restoration/index.html')).read()
CHROME_TOP = src[src.index('</head>'):src.index('<main')]
CHROME_TAIL = src[src.index('</main>'):]
HEAD_LINKS = src[src.index('<meta name="theme-color"'):src.index('<script type="application/ld+json">')]
def head(title, desc, url, robots='', extra=''):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
{'<meta name="robots" content="' + robots + '">' if robots else ''}<link rel="canonical" href="{url}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{url}">
<meta property="og:type" content="website">
{HEAD_LINKS}{extra}
<style>
.lgrid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:18px;margin:16px 0}}
.lcard{{border:1px solid var(--line);border-radius:14px;overflow:hidden;background:#fff;display:flex;flex-direction:column;text-decoration:none;color:inherit}}
.lcard img{{width:100%;aspect-ratio:16/9;object-fit:cover;background:#eef2f6;display:block}}
.lcard .b{{padding:12px 14px}} .lcard h3{{font-size:16px;margin:0 0 6px;line-height:1.3}}
.lcard .m{{font-size:13px;color:var(--muted)}}
.xbadge{{display:inline-block;background:#fff3d6;color:#7a4b00;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700}}
.chips button{{border:1px solid var(--line);background:#fff;border-radius:999px;padding:6px 12px;margin:3px;cursor:pointer;font-weight:600}}
.chips button.on{{background:var(--navy,#00264d);color:#fff;border-color:var(--navy,#00264d)}}
.vwrap{{position:relative;aspect-ratio:16/9;border-radius:14px;overflow:hidden;background:#000;margin:14px 0}} .vwrap iframe{{position:absolute;inset:0;width:100%;height:100%;border:0}}
.lform label{{display:block;font-weight:600;margin:12px 0 4px}} .lform input,.lform select,.lform textarea{{width:100%;padding:10px;border:1px solid var(--line);border-radius:8px;font:inherit}}
.lform textarea{{min-height:110px}} .lnote{{border:1px solid var(--line);border-radius:14px;padding:14px 18px;background:#f6f9fc;margin:14px 0}}
</style>
</head>'''

def embed(v):
    if v.get('provider') == 'vimeo': return f'https://player.vimeo.com/video/{esc(v["video_id"])}'
    return f'https://www.youtube-nocookie.com/embed/{esc(v["video_id"])}?rel=0'

def write(path, doc):
    p = os.path.join(R, path.strip('/'), 'index.html'); os.makedirs(os.path.dirname(p), exist_ok=True)
    old = open(p).read() if os.path.exists(p) else None
    if old != doc: open(p, 'w').write(doc)

def city_path(v):
    if not v.get('territory_slug') or not v.get('state'): return None
    st = v['territory_slug'].split('-', 1)
    return None

# territory slug -> city page path, from the site's own city folders
CITY = {}
for st in os.listdir(os.path.join(R, 'water-damage')):
    d = os.path.join(R, 'water-damage', st)
    if not os.path.isdir(d): continue
    for c in os.listdir(d):
        if os.path.exists(os.path.join(d, c, 'index.html')):
            CITY.setdefault(c, []).append(f'/water-damage/{st}/{c}/')
def city_url(v):
    t = v.get('territory_slug') or ''
    if '-' not in t: return None
    abbr, c = t.split('-', 1)
    for u in CITY.get(c, []):
        pg = open(os.path.join(R, u.strip('/'), 'index.html')).read(1500)
        if f', {abbr.upper()} ' in pg or f', {abbr.upper()}<' in pg or f', {abbr.upper()} |' in pg: return u
    return CITY.get(c, [None])[0]

SHARE_JS = '''<script>
(function(){
  var C=window.FAF_CONFIG||{}, f=document.getElementById('lform'), msg=document.getElementById('lmsg');
  var r=new URLSearchParams(location.search).get('r');
  if(r==='confirmed'){document.getElementById('ldone').innerHTML='<div class="lnote"><b>Thanks, your email is confirmed.</b> Our AI is reviewing your video now. You\\'ll get an email in a few minutes saying it\\'s live, or what to change.</div>';}
  if(r==='missing'){document.getElementById('ldone').innerHTML='<div class="lnote">That confirm link has expired or was already used. You can share the video again below.</div>';}
  fetch(C.SUPABASE_URL+'/rest/v1/public_territories?select=slug,city,state&order=state,city',{headers:{apikey:C.SUPABASE_KEY}}).then(function(x){return x.json()}).then(function(t){
    var s=document.getElementById('lterr'); (t||[]).filter(function(x){return !/^mold-/.test(x.slug)}).forEach(function(x){var o=document.createElement('option');o.value=x.slug;o.textContent=x.city+', '+x.state;s.appendChild(o);});
  }).catch(function(){});
  var mode='link';
  document.getElementById('lsrc').addEventListener('click',function(e){var s=e.target.dataset&&e.target.dataset.s; if(!s)return; mode=s; [].forEach.call(this.children,function(b){b.classList.toggle('on',b===e.target)});
    document.getElementById('lsrc-link').hidden=s!=='link'; document.getElementById('lsrc-file').hidden=s!=='file';});
  function api(body){return fetch(C.SUPABASE_URL+'/functions/v1/learn',{method:'POST',headers:{'Content-Type':'application/json',apikey:C.SUPABASE_KEY},body:JSON.stringify(body)}).then(function(x){return x.json()});}
  function frames(file){return new Promise(function(res){var v=document.createElement('video'),out=[],url=URL.createObjectURL(file),n=6,i=0; v.muted=true; v.playsInline=true; v.preload='auto'; v.src=url;
    var done=function(){URL.revokeObjectURL(url); res(out);}; var t=setTimeout(done,25000);
    v.onloadedmetadata=function(){var d=v.duration||0; if(!d||!isFinite(d)){clearTimeout(t);return done();} var step=function(){ if(i>=n){clearTimeout(t);return done();} v.currentTime=Math.min(d-0.1,d*(i+0.5)/n); };
      v.onseeked=function(){try{var w=Math.min(640,v.videoWidth||640),h=Math.round(w*(v.videoHeight||360)/(v.videoWidth||640)),c=document.createElement('canvas');c.width=w;c.height=h;c.getContext('2d').drawImage(v,0,0,w,h);out.push(c.toDataURL('image/jpeg',0.7));}catch(e){} i++; step();}; step();};
    v.onerror=function(){clearTimeout(t);done();};});}
  function put(url,file,prog){return new Promise(function(res,rej){var x=new XMLHttpRequest(); x.open('PUT',url); x.setRequestHeader('x-upsert','false');
    x.upload.onprogress=function(e){if(e.lengthComputable)prog.textContent='Uploading '+Math.round(e.loaded*100/e.total)+'%...';};
    x.onload=function(){x.status<300?res():rej(new Error('Upload failed ('+x.status+')'));}; x.onerror=function(){rej(new Error('Upload failed'));};
    var fd=new FormData(); fd.append('cacheControl','3600'); fd.append('',file); x.send(fd);});}
  f.addEventListener('submit',function(e){e.preventDefault(); var d=Object.fromEntries(new FormData(f).entries()); d.agree=!!f.agree.checked; d.action='submit';
    var b=f.querySelector('button[type=submit]'), prog=document.getElementById('lprog'); msg.textContent=''; msg.style.color='';
    var fail=function(t){b.disabled=false; b.textContent='Send for review'; msg.style.color='#b42318'; msg.textContent=t;};
    var send=function(){ return api(d).then(function(j){ if(j.error) return fail(j.error);
      f.outerHTML='<div class="lnote"><b>Check your email.</b> We sent a confirm link to '+(d.email||'you')+'. Click it and our AI reviews your video right away.</div>'; }); };
    b.disabled=true; b.textContent='Sending...';
    if(mode==='file'){ var file=document.getElementById('lfile').files[0]; delete d.video_url;
      if(!file) return fail('Choose a video file to upload.'); if(file.size>52428800) return fail('That file is over 50 MB. Trim it, or paste a YouTube link instead.');
      if(!d.email||!d.title||!d.summary||d.summary.length<120||!d.agree) return fail('Fill in the title, a few sentences on what it teaches (120+ characters), your email, and tick the box first.');
      var ext=(file.name.split('.').pop()||'mp4').toLowerCase();
      prog.textContent='Reading the video...';
      frames(file).then(function(fr){ d.frames=fr; return api({action:'upload_url',ext:ext,size:file.size}); }).then(function(u){ if(u.error) throw new Error(u.error); d.upload_path=u.path; return put(u.url,file,prog); })
        .then(function(){ prog.textContent='Uploaded.'; return send(); }).catch(function(err){ prog.textContent=''; fail(err.message||'Upload failed. Try again.'); });
    } else { if(!d.video_url) return fail('Paste your YouTube or Vimeo link.'); send().catch(function(){fail('Something went wrong. Try again.');}); }
  });
})();
</script>'''

HUB_JS = '''<script>
(function(){
  var C=window.FAF_CONFIG||{}, T=%s, all=[], built={}, topic='', q='';
  var esc=function(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})};
  function link(v){return built[v.slug]?'/learn/v/'+v.slug+'/':'/learn/watch/?v='+encodeURIComponent(v.slug);}
  function card(v){return '<a class="lcard" href="'+link(v)+'"><img loading="lazy" src="'+esc(v.thumb_url)+'" alt=""><div class="b"><h3>'+esc(v.title)+'</h3><div class="m">'+esc(v.name||v.company)+(v.company&&v.name?', '+esc(v.company):'')+(v.city?' &middot; '+esc(v.city)+', '+esc(v.state):'')+'</div><div class="m" style="margin-top:6px"><span class="xbadge">FixAFlood Expert</span> '+esc(T[v.topic]||'')+'</div></div></a>';}
  function render(){
    var l=all.filter(function(v){return (!topic||v.topic===topic)&&(!q||(v.title+' '+v.name+' '+v.company+' '+v.city).toLowerCase().indexOf(q)>=0)});
    var f=all.filter(function(v){return v.featured}).slice(0,3);
    document.getElementById('lfeat').innerHTML=f.length&&!topic&&!q?'<h2>Featured</h2><div class="lgrid">'+f.map(card).join('')+'</div>':'';
    document.getElementById('lgrid').innerHTML=l.map(card).join('')||'<p class="muted">No videos here yet. <a href="/learn/share/">Be the first to share one.</a></p>';
    document.getElementById('lcount').textContent=l.length+' video'+(l.length===1?'':'s');
  }
  document.getElementById('lchips').innerHTML='<button class="on" data-t="">All</button>'+Object.keys(T).map(function(k){return '<button data-t="'+k+'">'+esc(T[k])+'</button>'}).join('');
  document.getElementById('lchips').addEventListener('click',function(e){if(!e.target.dataset||e.target.dataset.t===undefined)return; topic=e.target.dataset.t; [].forEach.call(this.children,function(b){b.classList.toggle('on',b===e.target)}); render();});
  document.getElementById('lq').addEventListener('input',function(){q=this.value.toLowerCase().trim(); render();});
  var t0=new URLSearchParams(location.search).get('topic'); if(t0&&T[t0]){topic=t0;}
  Promise.all([fetch('/learn/built.json').then(function(x){return x.ok?x.json():{}}).catch(function(){return {}}),
    fetch(C.SUPABASE_URL+'/rest/v1/learn_videos?select=*&order=featured.desc,approved_at.desc&limit=600',{headers:{apikey:C.SUPABASE_KEY}}).then(function(x){return x.json()})]).then(function(r){
    built=r[0]||{}; all=Array.isArray(r[1])?r[1]:[]; if(topic){[].forEach.call(document.getElementById('lchips').children,function(b){b.classList.toggle('on',b.dataset.t===topic)});} render();
  }).catch(function(){document.getElementById('lgrid').innerHTML='<p class="muted">Videos could not load. Refresh to try again.</p>';});
})();
</script>''' % json.dumps(TOPICS)

WATCH_JS = '''<script>
(function(){
  var C=window.FAF_CONFIG||{}, T=%s, s=new URLSearchParams(location.search).get('v')||'';
  var esc=function(x){return String(x==null?'':x).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})};
  fetch(C.SUPABASE_URL+'/rest/v1/learn_videos?select=*&slug=eq.'+encodeURIComponent(s),{headers:{apikey:C.SUPABASE_KEY}}).then(function(x){return x.json()}).then(function(r){
    var v=r&&r[0], el=document.getElementById('lwatch'); if(!v){el.innerHTML='<h1>Video not found</h1><p><a href="/learn/">Browse all videos</a></p>';return;}
    document.title=v.title+' | FixAFlood Learn';
    var src=v.provider==='vimeo'?'https://player.vimeo.com/video/'+v.video_id:'https://www.youtube-nocookie.com/embed/'+v.video_id+'?rel=0';
    var player=v.provider==='upload'?'<video controls playsinline preload="metadata" poster="'+esc(v.thumb_url)+'" src="'+esc(v.video_url)+'" style="position:absolute;inset:0;width:100%%;height:100%%;background:#000"></video>':'<iframe src="'+src+'" title="'+esc(v.title)+'" allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe>';
    el.innerHTML='<nav class="crumbs"><a href="/">Home</a> / <a href="/learn/">Learn</a> / '+esc(T[v.topic]||'')+'</nav><h1>'+esc(v.title)+'</h1><p class="m"><span class="xbadge">FixAFlood Expert</span> '+esc(v.name||'')+(v.company?', '+esc(v.company):'')+(v.city?' &middot; '+esc(v.city)+', '+esc(v.state):'')+'</p>'
      +'<div class="vwrap">'+player+'</div>'
      +(v.takeaways&&v.takeaways.length?'<h2>Key takeaways</h2><ul>'+v.takeaways.map(function(t){return '<li>'+esc(t)+'</li>'}).join('')+'</ul>':'')
      +'<h2>About this video</h2>'+String(v.writeup||'').split(/\\n\\s*\\n/).map(function(p){return '<p>'+esc(p)+'</p>'}).join('')
      +'<p class="lnote">Need help now? Call <a href="tel:+18556962331">(855) 696-2331</a> or get a <a href="/">free damage assessment</a>. <br>Are you a pro? <a href="/learn/share/">Share your own how-to video</a> and earn a FixAFlood Expert badge.</p>';
    try{fetch(C.SUPABASE_URL+'/rest/v1/rpc/learn_view',{method:'POST',headers:{apikey:C.SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({s:s})});}catch(e){}
  });
})();
</script>''' % json.dumps(TOPICS)

def build_static():
    hub = head('FixAFlood Learn: How-To Videos from Restoration Pros', 'Free how-to videos from local water damage, mold, fire, plumbing and insurance pros. Learn what to do after a leak, flood, fire or mold problem.', 'https://fixaflood.com/learn/') + CHROME_TOP + f'''<main><section class="wrap" style="padding:28px 0">
<nav class="crumbs"><a href="/">Home</a> / Learn</nav>
<h1>FixAFlood Learn</h1>
<p class="lead">Free how-to videos from local restoration companies, mold inspectors, plumbers, adjusters and estimators. Learn what to do after a leak, flood, fire or mold problem, from the people who fix them every day.</p>
<p><a class="btn btn-primary" href="/learn/share/">Are you a pro? Share a video</a> <a class="btn btn-ghost" href="tel:+18556962331">Need help now? (855) 696-2331</a></p>
<div id="lfeat"></div>
<div class="bar" style="flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px"><div class="chips" id="lchips"></div><input id="lq" placeholder="Search videos" style="padding:9px;border:1px solid var(--line);border-radius:8px;min-width:220px"> <span class="m" id="lcount"></span></div>
<div class="lgrid" id="lgrid"><p class="muted">Loading videos...</p></div>
<h2>Why we built this</h2>
<p>Most water, mold and fire damage gets worse in the first 24 to 48 hours, and homeowners rarely know what to do first. FixAFlood Learn collects short, practical videos from licensed pros so you can make good decisions fast: what to shut off, what to save, what your insurance needs, and when to call a professional.</p>
</section></main>''' + CHROME_TAIL.replace('</body>', HUB_JS + '\n</body>')
    write('/learn/', hub)
    topts = ''.join(f'<option value="{k}">{esc(n)}</option>' for k, n in TOPICS.items())
    profs = ''.join(f'<option>{p}</option>' for p in ["Restoration company", "Mold inspector", "Plumber", "Public adjuster", "Independent adjuster", "Estimator", "Roofer", "Contractor", "Home inspector", "Other"])
    share = head('Share a How-To Video | FixAFlood Learn for Pros', 'Restoration companies, mold inspectors, plumbers, adjusters and estimators: share a how-to video on FixAFlood Learn, earn an Expert badge and get seen by homeowners in your city.', 'https://fixaflood.com/learn/share/') + CHROME_TOP + f'''<main><section class="wrap narrow" style="padding:28px 0;max-width:820px">
<nav class="crumbs"><a href="/">Home</a> / <a href="/learn/">Learn</a> / Share a video</nav>
<h1>Share a how-to video, get seen by homeowners</h1>
<p class="lead">Restoration companies, mold inspectors, plumbers, adjusters and estimators: teach homeowners something useful and FixAFlood puts your expertise in front of people in your city.</p>
<div id="ldone"></div>
<div class="lnote"><b>What you get</b><ul style="margin:6px 0 0">
<li><b>FixAFlood Expert badge</b> on your video and your FixAFlood listing.</li>
<li><b>Your video on your city's page</b>, where homeowners land when they need help.</li>
<li><b>Its own page on FixAFlood Learn</b>, with a write-up that helps it show up in Google.</li>
<li><b>A free month of FixAFlood Pro</b> when your third video is approved.</li>
<li><b>Monthly featured pick:</b> the best video each month goes on the Learn home page.</li></ul></div>
<div class="lnote"><b>What gets approved</b><ul style="margin:6px 0 0">
<li>Teaches something specific: what to do after a burst pipe, how drying works, how to read a mold report, how a claim works.</li>
<li>Accurate and safe, following industry practice (IICRC, EPA). Proper PPE on mold, sewage and fire jobs.</li>
<li>Not an ad. A short mention of your company at the end is fine; a sales pitch isn't.</li>
<li>Your own video: a YouTube or Vimeo link (public or unlisted), or upload a file up to 50 MB.</li></ul>
<p class="m" style="margin:8px 0 0">After you confirm your email, our AI reviews the video. Strong videos go live in minutes; others get a quick look from our team or a note on what to change.</p></div>
<form id="lform" class="lform" novalidate>
<label>Your video</label>
<div class="chips" id="lsrc"><button type="button" class="on" data-s="link">Paste a YouTube or Vimeo link</button><button type="button" data-s="file">Upload a video file</button></div>
<div id="lsrc-link"><input name="video_url" placeholder="https://www.youtube.com/watch?v=..."></div>
<div id="lsrc-file" hidden><input type="file" id="lfile" accept="video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v"><p class="m" style="margin:4px 0 0">MP4, MOV or WEBM, up to 50 MB (about 1 to 3 minutes of phone video). Longer? Put it on YouTube and paste the link.</p><div id="lprog" class="m"></div></div>
<label>Video title</label><input name="title" required maxlength="140" placeholder="What to do in the first hour after a burst pipe">
<label>Topic</label><select name="topic">{topts}</select>
<label>What does it teach? (a few sentences)</label><textarea name="summary" required maxlength="3000" placeholder="The main steps or advice in the video, who it's for, and anything homeowners usually get wrong."></textarea>
<label>Transcript (optional, helps it get approved faster)</label><textarea name="transcript" maxlength="30000" placeholder="Paste the video's transcript or captions if you have them."></textarea>
<label>Your name</label><input name="name" required maxlength="120">
<label>Company</label><input name="company" required maxlength="160">
<label>You are a</label><select name="profession">{profs}</select>
<label>City you serve</label><select name="territory_slug" id="lterr"><option value="">Choose your city</option></select>
<label>Email</label><input name="email" type="email" required maxlength="200">
<label>Phone (optional)</label><input name="phone" maxlength="40">
<label>Company website (optional)</label><input name="website" maxlength="200">
<input name="website_url" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
<label style="font-weight:400;display:flex;gap:8px;align-items:flex-start"><input type="checkbox" name="agree" style="width:auto;margin-top:4px"> This is my own video (or my company's), it's educational, and FixAFlood may show it on fixaflood.com. I agree to the <a href="/terms/">terms</a>.</label>
<p><button class="btn btn-primary" type="submit">Send for review</button> <span id="lmsg" class="m"></span></p>
</form>
</section></main>''' + CHROME_TAIL.replace('</body>', SHARE_JS + '\n</body>')
    write('/learn/share/', share)
    watch = head('FixAFlood Learn', 'How-to video from a FixAFlood Expert.', 'https://fixaflood.com/learn/watch/', robots='noindex') + CHROME_TOP + '''<main><section class="wrap narrow" style="padding:28px 0;max-width:860px" id="lwatch"><p class="muted">Loading...</p></section></main>''' + CHROME_TAIL.replace('</body>', WATCH_JS + '\n</body>')
    write('/learn/watch/', watch)

def video_page(v, others):
    url = f'https://fixaflood.com/learn/v/{v["slug"]}/'
    who = (v.get('name') or '') + (', ' + v['company'] if v.get('company') and v.get('name') else (v.get('company') or ''))
    where = f'{v["city"]}, {v["state"]}' if v.get('city') else ''
    desc = (v.get('writeup') or v['title'])[:155].rsplit(' ', 1)[0] + '...'
    cu = city_url(v)
    ld = [{"@context": "https://schema.org", "@type": "VideoObject", "name": v['title'], "description": (v.get('writeup') or v['title'])[:500], "thumbnailUrl": v.get('thumb_url'),
           "uploadDate": (v.get('approved_at') or TODAY)[:10], **({} if v.get('provider') == 'upload' else {"embedUrl": embed(v).replace('&amp;', '&')}), "contentUrl": v.get('video_url'),
           "author": {"@type": "Organization", "name": v.get('company') or v.get('name') or 'FixAFlood Expert'}},
          {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": 1, "name": "Home", "item": "https://fixaflood.com/"},
           {"@type": "ListItem", "position": 2, "name": "Learn", "item": "https://fixaflood.com/learn/"}, {"@type": "ListItem", "position": 3, "name": v['title'], "item": url}]}]
    extra = ''.join(f'<script type="application/ld+json">{json.dumps(x, ensure_ascii=False)}</script>' for x in ld)
    player = (f'<video controls playsinline preload="metadata" poster="{esc(v.get("thumb_url"))}" src="{esc(v["video_url"])}" style="position:absolute;inset:0;width:100%;height:100%;background:#000"></video>' if v.get('provider') == 'upload'
              else f'<iframe src="{embed(v)}" title="{esc(v["title"])}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe>')
    paras = ''.join(f'<p>{esc(p.strip())}</p>' for p in re.split(r'\n\s*\n', v.get('writeup') or '') if p.strip())
    tk = ''.join(f'<li>{esc(t)}</li>' for t in (v.get('takeaways') or []))
    rel = ''.join(f'<a class="lcard" href="/learn/v/{esc(o["slug"])}/"><img loading="lazy" src="{esc(o.get("thumb_url"))}" alt=""><div class="b"><h3>{esc(o["title"])}</h3><div class="m">{esc(o.get("company") or o.get("name"))}</div></div></a>' for o in others[:3])
    body = f'''<main><section class="wrap narrow" style="padding:28px 0;max-width:860px">
<nav class="crumbs"><a href="/">Home</a> / <a href="/learn/">Learn</a> / <a href="/learn/?topic={esc(v.get("topic"))}">{esc(TOPICS.get(v.get("topic"), ""))}</a></nav>
<h1>{esc(v["title"])}</h1>
<p class="m"><span class="xbadge">FixAFlood Expert</span> {esc(who)}{' &middot; ' + esc(where) if where else ''}</p>
<div class="vwrap">{player}</div>
{'<h2>Key takeaways</h2><ul>' + tk + '</ul>' if tk else ''}
<h2>About this video</h2>{paras}
<p class="lnote">Need help now? Call <a href="tel:+18556962331">(855) 696-2331</a> or get a <a href="/">free damage assessment</a>.{(' See <a href="' + cu + '">restoration help in ' + esc(v["city"]) + '</a>.') if cu else ''}<br>Are you a pro? <a href="/learn/share/">Share your own how-to video</a>.</p>
{('<h2>More videos</h2><div class="lgrid">' + rel + '</div>') if rel else ''}
</section></main>'''
    doc = head(f'{v["title"]} | FixAFlood Learn', desc, url, extra=extra) + CHROME_TOP + body + CHROME_TAIL.replace('</body>', f'<script>(function(){{var C=window.FAF_CONFIG||{{}};try{{fetch(C.SUPABASE_URL+"/rest/v1/rpc/learn_view",{{method:"POST",headers:{{apikey:C.SUPABASE_KEY,"Content-Type":"application/json"}},body:JSON.stringify({{s:{json.dumps(v["slug"])}}})}});}}catch(e){{}}}})();</script>\n</body>')
    write(f'/learn/v/{v["slug"]}/', doc)
    return url

def inject(path, marker, blk):
    p = os.path.join(R, path.strip('/'), 'index.html')
    if not os.path.exists(p): return
    s = open(p).read(); m = f'<!--{marker}-->'
    new = (m + blk + m) if blk else ''
    if m in s: s2 = re.sub(re.escape(m) + r'.*?' + re.escape(m), lambda _: new, s, count=1, flags=re.S)
    elif blk: s2 = s.replace('</main>', new + '</main>', 1)
    else: return
    if s2 != s: open(p, 'w').write(s2)


CP_JS = """<script>
(function(){
  var C=window.FAF_CONFIG||{}, V={public_adjuster:'Public adjuster',adjuster:'Independent adjuster',estimator:'Estimating service'}, all=[], terr={};
  var esc=function(x){return String(x==null?'':x).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})};
  var r=new URLSearchParams(location.search).get('r');
  if(r==='confirmed')document.getElementById('cpdone').innerHTML='<div class="lnote"><b>Thanks, your email is confirmed.</b> Our team will verify your profile, usually within one business day, and email you when it shows as Verified.</div>';
  if(r==='missing')document.getElementById('cpdone').innerHTML='<div class="lnote">That link has expired or was already used.</div>';
  var sel=document.getElementById('cpcity'), fsel=document.getElementById('cpfterr');
  function render(){
    var t=sel.value, v=document.getElementById('cptype').value, q=document.getElementById('cpq').value.toLowerCase().trim();
    var l=all.filter(function(x){return (!t||x.territory_slug===t)&&(!v||x.vertical===v)&&(!q||(x.name+' '+(x.address||'')).toLowerCase().indexOf(q)>=0)});
    l.sort(function(a,b){return (b.verified-a.verified)||((b.reviews||0)-(a.reviews||0))});
    document.getElementById('cpcount').textContent=l.length+' listing'+(l.length===1?'':'s');
    document.getElementById('cplist').innerHTML=l.slice(0,300).map(function(x){
      return '<div class="lcard" style="padding:14px 16px"><div style="display:flex;justify-content:space-between;gap:8px"><b>'+esc(x.name)+'</b>'+(x.verified?'<span class="xbadge">Verified</span>':'')+'</div>'
       +'<div class="m">'+esc(V[x.vertical])+(terr[x.territory_slug]?' &middot; '+esc(terr[x.territory_slug]):'')+(x.reviews?' &middot; '+x.rating+'&#9733; ('+x.reviews+')':'')+'</div>'
       +(x.contact?'<div class="m">'+esc(x.contact)+(x.title?', '+esc(x.title):'')+'</div>':'')
       +(x.bio?'<p style="margin:6px 0;font-size:14px">'+esc(x.bio)+'</p>':'')
       +(x.license_no?'<div class="m">License '+esc(x.license_no)+(x.license_states?' ('+esc(x.license_states)+')':'')+'</div>':'')
       +(x.xactimate?'<div class="m">Writes Xactimate estimates</div>':'')
       +'<div style="margin-top:8px;font-size:14px">'+(x.phone?'<a href="tel:'+esc(x.phone.replace(/[^+0-9]/g,''))+'">'+esc(x.phone)+'</a> ':'')+(x.website?' &middot; <a href="https://'+esc(String(x.website).replace(/^https?:\\/\\//,''))+'" target="_blank" rel="noopener nofollow">Website</a>':'')
       +(x.verified?'':' &middot; <a href="#cpform" data-claim="'+x.id+'" data-name="'+esc(x.name)+'" data-v="'+x.vertical+'" data-t="'+esc(x.territory_slug)+'">Claim this listing</a>')+'</div></div>';
    }).join('')||'<p class="muted">No listings here yet. <a href="#cpform">Add your profile</a>.</p>';
  }
  document.getElementById('cplist').addEventListener('click',function(e){var a=e.target.closest('[data-claim]'); if(!a)return; var f=document.getElementById('cpf');
    f.prospect_id.value=a.dataset.claim; f.company.value=a.dataset.name; f.vertical.value=a.dataset.v; fsel.value=a.dataset.t;
    document.getElementById('cpformh').textContent='Claim '+a.dataset.name;});
  ['cpcity','cptype','cpq'].forEach(function(id){document.getElementById(id).addEventListener('input',render)});
  Promise.all([fetch(C.SUPABASE_URL+'/rest/v1/public_territories?select=slug,city,state&order=state,city',{headers:{apikey:C.SUPABASE_KEY}}).then(function(x){return x.json()}),
    fetch(C.SUPABASE_URL+'/rest/v1/public_claims_pros?select=*&limit=5000',{headers:{apikey:C.SUPABASE_KEY}}).then(function(x){return x.json()})]).then(function(rr){
    (rr[0]||[]).filter(function(x){return !/^mold-/.test(x.slug)}).forEach(function(x){terr[x.slug]=x.city+', '+x.state;});
    all=Array.isArray(rr[1])?rr[1]:[]; var have={}; all.forEach(function(x){have[x.territory_slug]=1});
    Object.keys(terr).forEach(function(k){var o=document.createElement('option');o.value=k;o.textContent=terr[k];fsel.appendChild(o); if(have[k]){var o2=o.cloneNode(true);sel.appendChild(o2);}});
    var t0=new URLSearchParams(location.search).get('city'); if(t0)sel.value=t0; render();
  });
  var f=document.getElementById('cpf'), msg=document.getElementById('cpmsg');
  function estMode(){ f.vertical.value='estimator'; f.prospect_id.value=''; document.getElementById('cpformh').textContent='Get free estimating access'; }
  document.getElementById('cpEstGo').addEventListener('click',estMode);
  if(/[?&]estimating=1/.test(location.search)||location.hash==='#estimating'){ estMode(); setTimeout(function(){document.getElementById('cpform').scrollIntoView();},300); }
  f.addEventListener('submit',function(e){e.preventDefault(); var d=Object.fromEntries(new FormData(f).entries()); d.agree=!!f.agree.checked; d.xactimate=!!f.xactimate.checked; d.wants_tool=!!f.wants_tool.checked; d.action='profile_submit';
    var b=f.querySelector('button[type=submit]'); b.disabled=true; msg.textContent='Sending...';
    fetch(C.SUPABASE_URL+'/functions/v1/learn',{method:'POST',headers:{'Content-Type':'application/json',apikey:C.SUPABASE_KEY},body:JSON.stringify(d)}).then(function(x){return x.json()}).then(function(j){
      b.disabled=false; if(j.error){msg.style.color='#b42318';msg.textContent=j.error;return;}
      f.outerHTML='<div class="lnote"><b>Check your email.</b> We sent a confirm link to '+esc(d.email)+'. After you click it, our team verifies your profile.</div>';
    }).catch(function(){b.disabled=false;msg.textContent='Something went wrong. Try again.';});
  });
})();
</script>"""

def build_claims():
    doc = head('Public Adjusters, Independent Adjusters & Estimators Directory | FixAFlood', 'Find public adjusters, independent insurance adjusters and estimating services by city. Pros: claim your free listing or add your profile.', 'https://fixaflood.com/claims-pros/') + CHROME_TOP + """<main><section class="wrap" style="padding:28px 0">
<nav class="crumbs"><a href="/">Home</a> / Adjusters &amp; estimators</nav>
<h1>Adjuster &amp; Estimator Directory</h1>
<p class="lead">Public adjusters, independent insurance adjusters and estimating services in FixAFlood cities. Restoration companies use it to find the people who move claims forward; homeowners use it to find a public adjuster.</p>
<div id="cpdone"></div>
<div class="lnote" style="border-color:#bcd3ee;background:#f3f8fe"><b>Estimators and adjusters: get free access to the FixAFlood estimating tool.</b> Write line-item restoration estimates from a 400+ item price list priced for your market, import Xactimate or carrier estimate PDFs, save price lists for carriers and TPAs, use templates, send e-sign documents and PDF claim packages. Sign up below and your workspace login arrives as soon as you confirm your email.
<p style="margin:10px 0 0"><a class="btn btn-primary" href="#cpform" id="cpEstGo">Get free estimating access</a> <a class="btn btn-ghost" href="#cpform">Claim or add your free listing</a></p></div>
<div class="bar" style="flex-wrap:wrap;gap:8px;margin:12px 0"><select id="cpcity" style="padding:9px;border:1px solid var(--line);border-radius:8px"><option value="">All cities</option></select>
<select id="cptype" style="padding:9px;border:1px solid var(--line);border-radius:8px"><option value="">All types</option><option value="public_adjuster">Public adjusters</option><option value="adjuster">Independent adjusters</option><option value="estimator">Estimating services</option></select>
<input id="cpq" placeholder="Search by name" style="padding:9px;border:1px solid var(--line);border-radius:8px;min-width:200px"> <span class="m" id="cpcount"></span></div>
<div class="lgrid" id="cplist"><p class="muted">Loading...</p></div>
<p class="m">Listings come from public business listings. FixAFlood doesn't take referral fees from adjusters, and listings aren't endorsements. Check licenses with your state insurance department before hiring a public adjuster.</p>
<section class="wrap narrow" id="cpform" style="max-width:820px;padding:20px 0">
<h2 id="cpformh">Claim your listing or add your profile</h2>
<p>Listing is <b>free</b>. Verified profiles show a Verified badge, your license, the areas you cover and a short bio, and sort to the top in your city.</p>
<p class="lnote"><b>Estimators:</b> pick "Estimating service" and you also get a <b>free FixAFlood estimating workspace</b> as soon as you confirm your email. Then tell us what to build next with the "Suggest a feature" button in the portal.</p>
<form id="cpf" class="lform" novalidate>
<input type="hidden" name="prospect_id">
<label>You are a</label><select name="vertical"><option value="public_adjuster">Public adjuster</option><option value="adjuster">Independent adjuster</option><option value="estimator">Estimating service</option></select>
<label>Company</label><input name="company" required maxlength="160">
<label>Your name</label><input name="name" required maxlength="120">
<label>Your title (optional)</label><input name="title" maxlength="80">
<label>Main city</label><select name="territory_slug" id="cpfterr"><option value="">Choose a city</option></select>
<label>Email</label><input name="email" type="email" required maxlength="200">
<label>Phone</label><input name="phone" maxlength="40">
<label>Website</label><input name="website" maxlength="200">
<label>Office address (optional)</label><input name="address" maxlength="200">
<label>License number (adjusters)</label><input name="license_no" maxlength="80">
<label>States licensed in</label><input name="license_states" maxlength="120" placeholder="CA, NV">
<label>Areas you cover</label><input name="areas" maxlength="300" placeholder="Bay Area, Sacramento, Reno">
<label>Short bio</label><textarea name="bio" maxlength="1500" placeholder="Claim types you handle, years in the field, certifications."></textarea>
<label>Languages (optional)</label><input name="languages" maxlength="120">
<label style="font-weight:400;display:flex;gap:8px"><input type="checkbox" name="xactimate" style="width:auto"> I write estimates in Xactimate</label>
<label style="font-weight:400;display:flex;gap:8px"><input type="checkbox" name="wants_tool" checked style="width:auto"> Give me free access to the FixAFlood estimating tool</label>
<input name="website_url" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
<label style="font-weight:400;display:flex;gap:8px;align-items:flex-start"><input type="checkbox" name="agree" style="width:auto;margin-top:4px"> I work for this business and the information is accurate. I agree to the <a href="/terms/">terms</a>.</label>
<p><button class="btn btn-primary" type="submit">Submit</button> <span id="cpmsg" class="m"></span></p>
</form>
<p class="m">Want more visibility? Share a how-to video on <a href="/learn/share/">FixAFlood Learn</a> and earn an Expert badge.</p>
</section>
</section></main>""" + CHROME_TAIL.replace('</body>', CP_JS + '\n</body>')
    write('/claims-pros/', doc)

def main():
    build_static()
    build_claims()
    vs = [v for v in videos() if v.get('slug')]
    urls, built = [], {}
    for v in vs:
        others = [o for o in vs if o['slug'] != v['slug'] and o.get('topic') == v.get('topic')]
        urls.append(video_page(v, others)); built[v['slug']] = 1
    # remove pages for videos no longer approved
    vd = os.path.join(R, 'learn/v')
    if os.path.isdir(vd):
        for d in os.listdir(vd):
            if d not in built:
                for f in os.listdir(os.path.join(vd, d)): os.remove(os.path.join(vd, d, f))
                os.rmdir(os.path.join(vd, d))
    open(os.path.join(R, 'learn/built.json'), 'w').write(json.dumps(built, sort_keys=True))
    # city pages
    by_city = {}
    for v in vs:
        cu = city_url(v)
        if cu: by_city.setdefault(cu, []).append(v)
    for st in os.listdir(os.path.join(R, 'water-damage')):
        d = os.path.join(R, 'water-damage', st)
        if not os.path.isdir(d): continue
        for c in os.listdir(d):
            cu = f'/water-damage/{st}/{c}/'
            if not os.path.exists(os.path.join(R, cu.strip('/'), 'index.html')): continue
            L = by_city.get(cu, [])[:6]
            blk = ''
            if L:
                cards = ''.join(f'<a class="lcard" href="/learn/v/{esc(v["slug"])}/" style="border:1px solid var(--line);border-radius:14px;overflow:hidden;text-decoration:none;color:inherit;background:#fff"><img loading="lazy" src="{esc(v.get("thumb_url"))}" alt="" style="width:100%;aspect-ratio:16/9;object-fit:cover;display:block"><div style="padding:10px 12px"><b style="display:block;line-height:1.3">{esc(v["title"])}</b><span style="font-size:13px;color:var(--muted)">{esc(v.get("company") or v.get("name"))} &middot; FixAFlood Expert</span></div></a>' for v in L)
                blk = f'<section><div class="wrap"><h2>Local pros teaching</h2><p>How-to videos from {esc(L[0]["city"])} pros on FixAFlood Learn.</p><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px">{cards}</div><p><a href="/learn/">More on FixAFlood Learn</a></p></div></section>'
            inject(cu, 'faf-learn', blk)
    # directory listings: Expert badge + their videos
    by_listing = {}
    for v in vs:
        if v.get('listing_id'): by_listing.setdefault(v['listing_id'], []).append(v)
    try: listings = json.load(open(os.path.join(R, 'data/listings.json')))
    except Exception: listings = {}
    for lid, L in by_listing.items():
        x = listings.get(lid)
        if not x or not x.get('u'): continue
        lis = ''.join(f'<li><a href="/learn/v/{esc(v["slug"])}/">{esc(v["title"])}</a></li>' for v in L)
        inject(x['u'], 'faf-learn', f'<section><div class="wrap"><p><span style="display:inline-block;background:#fff3d6;color:#7a4b00;border-radius:999px;padding:3px 10px;font-weight:700">FixAFlood Expert</span></p><h2>How-to videos from this company</h2><ul>{lis}</ul></div></section>')
    # sitemap
    smp = os.path.join(R, 'sitemap.xml'); sm = open(smp).read()
    sm = re.sub(r'<url><loc>https://fixaflood\.com/learn/v/[^<]*</loc>.*?</url>', '', sm)
    add = ''.join(f'<url><loc>{u}</loc><lastmod>{TODAY}</lastmod></url>' for u in urls)
    for u in ['https://fixaflood.com/learn/', 'https://fixaflood.com/learn/share/', 'https://fixaflood.com/claims-pros/']:
        if f'<loc>{u}</loc>' not in sm: add += f'<url><loc>{u}</loc><lastmod>{TODAY}</lastmod></url>'
    sm2 = sm.replace('</urlset>', add + '</urlset>')
    if sm2 != open(smp).read(): open(smp, 'w').write(sm2)
    print(f'learn: {len(vs)} videos, {len(by_city)} city pages, {len(by_listing)} listings')

if __name__ == '__main__':
    main()
