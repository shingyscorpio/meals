/* service worker：让页面断网也能打开，改了代码又不用折腾
   页面本身走「网络优先」——打开一次就是最新的，只有断网或网络太慢才用上一次的兜底；
   图标、清单这些不常变的走「先给缓存、后台更新」。
   v23：首页从 475 KB 瘦到 324 KB，再给网络请求加超时——
   国内连 GitHub Pages 时常要十几秒甚至传一半断流，以前没超时，
   PWA 启动画面就一直卡在图标，或者在半截 HTML 上白屏 */
const CACHE = 'meals-v23';
const ASSETS = ['./', './manifest.json', './icon-192.png', './icon-512.png'];

/* 带超时的 fetch：超时就当网络失败，让调用方立刻回落缓存，不干等 */
function timedFetch(req, ms){
  return new Promise(function(resolve, reject){
    var done = false;
    var t = setTimeout(function(){
      if(done) return;
      done = true; reject(new Error('network timeout'));
    }, ms);
    fetch(req).then(function(r){
      if(done) return;
      done = true; clearTimeout(t); resolve(r);
    }, function(e){
      if(done) return;
      done = true; clearTimeout(t); reject(e);
    });
  });
}

/* 缓存里也没有完整页面时，给一张能看懂、能重试的提示页，而不是干白屏 */
function offlinePage(){
  return new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>今天这顿 · 暂时打不开</title>' +
    '<div style="font:15px/1.8 system-ui,sans-serif;color:#4A463F;background:#FAF7F0;min-height:100vh;' +
    'display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box">' +
    '<div style="max-width:320px;text-align:center">' +
    '<div style="font-size:17px;font-weight:600;margin-bottom:10px">网络有点卡，页面没传完</div>' +
    '<div style="font-size:13px;color:#8A8478;margin-bottom:18px">' +
    '这台设备上还没有存过完整页面，等网络稳一点再打开一次就好。</div>' +
    '<button onclick="location.reload()" style="border:0;background:#3C6B4F;color:#fff;' +
    'padding:10px 22px;border-radius:10px;font-size:14px;cursor:pointer">重试</button>' +
    '</div></div>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* 首页是离线兜底的命根子，先单独取一次（8 秒为限），存好了再接管；
         其余图标、清单慢慢补，某一个失败不至于让整个安装挂掉 */
      return timedFetch(new Request(self.registration.scope, { cache: 'reload' }), 8000)
        .then(function (r) { if (r && r.ok) return c.put('./', r.clone()); })
        .catch(function () {})
        .then(function () {
          return Promise.all(ASSETS.slice(1).map(function (u) {
            return c.add(u).catch(function () {});
          }));
        });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (ks) {
      return Promise.all(ks.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  /* 页面：先问网络，最多等 7 秒。拿到就顺手存一份；
     超时 / 断网就回落到上一次存的完整页面，绝不把半截 HTML 交给浏览器 */
  if (req.mode === 'navigate') {
    e.respondWith(
      timedFetch(req, 7000).then(function (r) {
        if (r && r.ok) {
          const cp = r.clone();
          caches.open(CACHE).then(function (c) { c.put('./', cp); }).catch(function () {});
        }
        return r;
      }).catch(function () {
        return caches.match('./', { ignoreSearch: true }).then(function (hit) {
          return hit || offlinePage();
        });
      })
    );
    return;
  }

  /* 每日灵感清单 + 菜谱包：必须每次问网络。
     recs.json 走缓存会一直显示昨天那道；
     seed-recipes.json 走缓存的话，点「装最新菜谱」第一次拿到的还是旧包 */
  /* pack-ver.json 也在里面：它要是走了缓存，手机上就会一直看到「有更新」
     或者一直看不到——取决于上次缓存的是哪一版 */
  const isRecs = /\/recs\.json$/.test(url.pathname);
  const isPackVer = /\/pack-ver\.json$/.test(url.pathname);
  const fresh = isRecs || isPackVer || /\/seed-recipes\.json$/.test(url.pathname);
  if (fresh) {
    const name = isRecs ? './recs.json' : (isPackVer ? './pack-ver.json' : './seed-recipes.json');
    e.respondWith(
      timedFetch(req, 8000).then(function (r) {
        if (r && r.ok) {
          const cp = r.clone();
          caches.open(CACHE).then(function (c) { c.put(name, cp); }).catch(function () {});
        }
        return r;
      }).catch(function () {
        return caches.match(name, { ignoreSearch: true }).then(function (h) {
          if (h) return h;
          var empty = name === './recs.json' ? '{"recs":[]}' : (name === './pack-ver.json' ? '{}' : '{"data":null}');
          return new Response(empty, { headers: { 'Content-Type': 'application/json' } });
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      const fresh = timedFetch(req, 8000).then(function (r) {
        if (r && r.ok) {
          const cp = r.clone();
          caches.open(CACHE).then(function (c) { c.put(req, cp); }).catch(function () {});
        }
        return r;
      }).catch(function () { return hit; });

      if (hit) return hit;
      return fresh;
    })
  );
});
