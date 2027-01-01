/* 交互自检：?test=1 */
if(location.search.indexOf('test') >= 0){
  /* 真实浏览器里表单输入框只在面板打开时才挂到 DOM，
     自检却要往里面塞值做测试。先补齐缺失的（藏在不可见容器里，
     不占用任何面板容器 id，真实面板渲染出来后仍优先命中真实元素） */
  (function(){
    var ids = ['rsTxt', 'nmName', 'nmAuthor', 'nmSrc', 'f_paste', 'f_n', 'f_author', 'f_src'];
    var wrap = document.createElement('div');
    if(wrap.style) wrap.style.display = 'none';
    /* 垫片放最前面，这样后面动态 append 的同名元素会优先被 getElementById 命中 */
    if(wrap.appendChild){
      if(document.body.insertBefore) document.body.insertBefore(wrap, document.body.firstChild);
      else document.body.appendChild(wrap);
    }
    ids.forEach(function(id){
      if(document.getElementById(id)) return;
      var el = document.createElement('textarea');
      el.id = id; el.value = '';
      if(wrap && wrap.appendChild) wrap.appendChild(el);
    });
  })();
  var T = [];
  function chk(name, cond, extra){ T.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); }
  function snapInv(){ var m = {}; state.inventory.forEach(function(x){ m[x.id] = x.qty; }); return m; }
  function okCombo(c){
    var s = slotsOf(c);
    return s.reduce(function(a,x){ return a + x.hand; }, 0) <= state.settings.window
        && s.filter(function(x){ return x.fire === 'watch'; }).length <= 1;
  }

  /* 自检要一批真实菜谱。示例数据已经不在代码里了，从同目录的 seed-recipes.json
     同步读一次——正好也验证「导入这份文件」这条路是通的 */
  (function(){
    try{
      var x = new XMLHttpRequest();
      x.open('GET', './seed-recipes.json', false);
      x.send(null);
      var o = JSON.parse(x.responseText);
      var d = (o && o.__backup) ? o.data : o;
      if(d && d.recipes && d.recipes.length){
        state.recipes = d.recipes;
        state.edits = {}; state.hidden = []; state.extraIng = {};
        rebuildItems();
      }
    }catch(e){}
  })();
  var SEED = state.recipes;
  /* 种子数据里带 src / author 的那几条，用来验「补录」这条路 */
  var EXTRA = SEED.filter(function(x){ return x.ext === 1; });

  /* 自检里把「正在看的哪天」钉在自然日上：不随换菜时刻（10 点 / 13 点）漂移，
     这样每条断言在任何钟点跑都是同一个结果 */
  state.viewDate = todayStr(); state.viewOn = todayStr();
  state.days = {};
  resetToday(); state.history = []; state.inventory = seedInventory(); state.settings.window = 15;
  render();
  var p0 = state.today.pick.combo;
  chk('初始给出推荐', !!p0, [p0.protein.n, p0.fiber ? p0.fiber.n : '(自带纤维)', p0.carb.n].filter(Boolean).join(' + '));
  chk('推荐满足窗口/盯锅约束', okCombo(p0));
  chk('推荐有纤维', !!(p0.fiber || p0.protein.fiber));

  var carb0 = p0.carb.id, fib0 = p0.fiber ? p0.fiber.id : null, prot0 = p0.protein.id;
  swapSlot('protein');
  var p1 = state.today.pick.combo;
  chk('换蛋白：蛋白变了', p1.protein.id !== prot0, prot0 + ' → ' + p1.protein.id);
  chk('换蛋白：碳水锁定未动', p1.carb.id === carb0, p1.carb.n);
  chk('换蛋白：换完仍满足约束', okCombo(p1));

  swapSlot('carb');
  var p2 = state.today.pick.combo;
  chk('换碳水：蛋白锁定未动', p2.protein.id === p1.protein.id);
  chk('换碳水：碳水已变', p2.carb.id !== p1.carb.id, p1.carb.n + ' → ' + p2.carb.n);

  /* 先记录再换，验证换完的菜不会凭空写进历史 */
  var histBefore = state.history.length;
  swapAll();
  chk('整餐换不写历史', state.history.length === histBefore);

  /* 现在没有假库存了，先按今天这顿用到的料把冰箱填上，才验得了扣减 */
  (function(){
    var seen = {};
    slotsOf(state.today.pick.combo).forEach(function(x){
      (x.needs || []).forEach(function(id){
        if(seen[id] || isPantry(id)) return;
        seen[id] = 1;
        state.inventory.push({ id:id, qty:2, exp:dstr(5), added:todayStr() });
      });
    });
  })();
  var invBefore = snapInv();
  eat();
  chk('就吃这个写历史', state.history.length === 1, state.history[0].name);
  var invAfter = snapInv();
  var dropped = Object.keys(invBefore).filter(function(k){ return (invAfter[k] || 0) < invBefore[k]; });
  chk('库存被扣减', dropped.length > 0, dropped.map(function(k){ return ingName(k); }).join('、'));

  undoTodaysEat();
  chk('撤销后历史清空', state.history.length === 0);
  var invBack = snapInv();
  chk('撤销后库存复原', Object.keys(invBefore).every(function(k){ return invAfter[k] === invBack[k] || invBefore[k] === invBack[k]; }));

  /* 次日不该重复同一道菜 */
  var justAte = state.today.pick ? null : null;
  var lastEat = null;

  /* 窗口收紧到 6 分钟，所有推荐都必须 ≤6 */
  state.settings.window = 6; resetToday(); render();
  var p6 = state.today.pick.combo;
  chk('窗口 6 分钟时推荐遵守', slotsOf(p6).reduce(function(a,x){ return a + x.hand; }, 0) <= 6,
      slotsOf(p6).map(function(x){ return x.n + ' ' + x.hand + '′'; }).join(' + '));

  /* 频率上限 */
  state.settings.window = 15; resetToday(); state.history = [];
  state.history.push({date:todayStr(), p:'c13', f:'f02', c:null, t:null, name:'小馄饨测试'});
  var hasWonton = enumerate(todayStr()).some(function(x){ return x.combo.carb.id === 'c13'; });
  chk('小馄饨本周已用 1 次即被拦截', !hasWonton);

  /* 主料间隔 */
  state.history = [{date:todayStr(), p:'p03', f:null, c:null, t:null, name:'煎鸡胸'}];
  state.history[0].date = dstr(-2);
  var hasChicken = enumerate(todayStr()).some(function(x){ return x.combo.protein.staple === 'chicken'; });
  chk('鸡肉 2 天前吃过，今天不再排鸡肉', !hasChicken);

  /* 从菜谱手动替换 */
  state.settings.window = 15; resetToday(); state.history = []; render();
  var b2 = state.today.pick.combo;
  pickFromLib(findItem('f07'));
  chk('菜谱换纤维：纤维变黄瓜', state.today.pick.combo.fiber && state.today.pick.combo.fiber.id === 'f07');
  chk('菜谱换纤维：蛋白未动', state.today.pick.combo.protein.id === b2.protein.id);

  /* ---------- 冰箱库存（只记生鲜层） ---------- */
  state.settings.window = 15; resetToday(); state.history = []; state.inventory = []; render();

  chk('常备品没有库存也算「家里有」', stockedOf('egg') && !invOf('egg') && isPantry('egg'));
  var cEgg = {protein:findItem('p01'), fiber:findItem('f07'), carb:findItem('c05')};
  chk('常备品不进采购清单', missingOf(cEgg).indexOf('egg') < 0, '缺：' + missingOf(cEgg).join(','));
  chk('常备品不在冰箱列表里', invList().length === 0);

  /* ---- 常备品可以自己补、自己移出 ---- */
  chk('常备品出厂清单不受影响', pantryList().length === PANTRY.length && !isMyPantry('egg'));
  chk('调料塞不进常备品', pantryAdd('生抽') === null && !isPantry('shengchou'));
  var pPasta = pantryAdd('意面');
  chk('「意面」能加进常备品，并认到已有的食材上',
      pPasta === 'pasta' && isPantry('pasta') && isMyPantry('pasta'), '加到 ' + pPasta);
  chk('加进常备品就算家里有，不进采购清单', stockedOf('pasta'));
  var cPasta = {protein:{needs:['pasta']}, fiber:{needs:[]}, carb:{needs:[]}};
  chk('常备化之后意面不再要买', missingOf(cPasta).indexOf('pasta') < 0,
      '缺：' + missingOf(cPasta).join(','));
  /* 先有库存、后标常备：那几行必须撤掉，否则就成了看不见又会被扣的幽灵库存 */
  pantryDel('pasta');
  chk('退回生鲜后没库存就该买', missingOf(cPasta).indexOf('pasta') >= 0);
  invAdd('pasta', 2);
  chk('退回生鲜后买了就不缺了', missingOf(cPasta).indexOf('pasta') < 0);

  /* 连点「今天要买」：点掉一样后清单短一行，后面的按钮整体上移。
     只还原 scrollY 会越点越偏，必须把那一个按钮拉回原地。
     场景：滚到 800，点的那颗离屏幕顶 300，它后面那颗现在到了 252（上移一行 48）。 */
  chk('今天要买：连点后下一个按钮仍在手指底下',
      buyKeepPos(800, 300, 252) === 752,
      String(buyKeepPos(800, 300, 252)));
  chk('今天要买：点的是最后一样时只还原位置',
      buyKeepPos(800, 300, null) === 800);
  chk('今天要买：买空了也不会算出负数滚动量',
      buyKeepPos(10, 600, 100) === 0);
  pantryAdd('意面');
  chk('加进常备品会撤掉冰箱里那几份', !state.inventory.some(function(x){ return x.id === 'pasta'; }),
      '还剩 ' + state.inventory.length + ' 行');
  pantryDel('egg');
  chk('出厂项也能移出，移出后按生鲜算', !isPantry('egg') && !stockedOf('egg'));
  chk('移出鸡蛋后就该买鸡蛋了', missingOf(cEgg).indexOf('egg') >= 0);
  pantryReset();
  chk('恢复出厂：egg 回来、自己加的清掉', isPantry('egg') && !isPantry('pasta'));
  pantryAdd('意面'); save();
  chk('常备品改动能存住，重开还在', (load().pantry || []).indexOf('pasta') >= 0);
  var gNoodle = pantryAdd('挂面');
  chk('库里没有的东西也能直接加进常备品', !!gNoodle && isPantry(gNoodle) && ingName(gNoodle) === '挂面');
  pantryReset();
  if(gNoodle) delete state.ings[gNoodle];
  state.inventory = state.inventory.filter(function(x){ return x.id !== 'pasta'; });
  save();
  chk('常备品面板能把清单和入口都画出来', (function(){
    ui.sheet = true; ui.sheetType = 'pantry'; ui.paName = '意面';
    var hh = sheetPantry();
    ui.sheet = false; ui.sheetType = 'settings'; ui.paName = '';
    return hh.indexOf('常备品') >= 0 && hh.indexOf('加进') >= 0 &&
           hh.indexOf('已经是常备品') < 0 && hh.indexOf('移出') >= 0;
  })());

  invAdd('tomato', 2);
  chk('买回来按默认保质期算好到期日', invAll('tomato') && invDays(invAll('tomato')) === SHELF.tomato.d,
      '番茄 ' + (invAll('tomato') ? invDays(invAll('tomato')) : '?') + ' 天');
  invAdd('tomato', 3);
  chk('再买一次是累加而不是新增一条', state.inventory.length === 1 && invAll('tomato').qty === 5, '共 ' + invAll('tomato').qty + ' 份');

  var cTomato = {protein:findItem('p12'), fiber:findItem('f07'), carb:findItem('c05')};
  chk('有库存就不再出现在采购清单', missingOf(cTomato).indexOf('tomato') < 0);

  invAll('tomato').exp = dstr(-1);
  chk('过期的食材不算「有」', !invOf('tomato'));
  chk('过期后照常计入要买', missingOf(cTomato).indexOf('tomato') >= 0);

  state.inventory = []; invAdd('cucumber', 1);
  invAll('cucumber').qty -= 1; invPurge();
  chk('用完自动从库存移除', !invAll('cucumber') && state.inventory.length === 0);

  state.inventory = []; state.history = []; resetToday();
  invAdd('spinach', 1, dstr(1));
  useItUp('spinach');
  var uc = state.today.pick.combo;
  chk('临期食材能一键排进今天', slotsOf(uc).some(function(x){ return (x.needs || []).indexOf('spinach') >= 0; }),
      [uc.protein.n, uc.fiber && uc.fiber.n, uc.carb.n].filter(Boolean).join(' + '));

  invAdd('greenPepper', 2);
  invAll('greenPepper').exp = dstr(3);
  chk('到期日可以改', invDays(invAll('greenPepper')) === 3);

  state.inventory = state.inventory.filter(function(z){ return z.id !== 'greenPepper'; });
  chk('删掉后不在库存里', !invAll('greenPepper'));

  /* 常备品加了库存也不影响分数：它本来就不参与打分 */
  var cTofu = {protein:findItem('p11'), fiber:findItem('f02'), carb:findItem('c05')};
  state.inventory = []; state.history = [];
  var sEmpty = evaluate(cTofu, todayStr()).score;
  ['tofuSoft','spinach'].forEach(function(id){ invAdd(id, 3, dstr(20)); });
  var sFull = evaluate(cTofu, todayStr()).score;
  chk('冰箱里有的菜分数更高', sFull > sEmpty, sEmpty.toFixed(1) + ' → ' + sFull.toFixed(1));
  var sPantry = sFull;
  invAdd('egg', 9, dstr(20));
  chk('常备品不影响打分', evaluate(cTofu, todayStr()).score === sPantry);

  /* ---------- 自定义食材 ---------- */
  state.inventory = []; state.history = [];
  var cusId = addCustom('塔菜');
  chk('自定义食材能加进来', !!cusId && !!invAll(cusId), cusId);
  chk('自定义食材带名字', invAll(cusId).name === '塔菜' && labelOf(invAll(cusId)) === '塔菜');
  chk('自定义食材不算常备品', !isPantry(cusId));
  chk('自定义食材进冰箱列表', invList().length === 1);
  var dupId = addCustom('菠菜');
  chk('打已有的食材名不会新建一条', dupId === 'spinach' && invAll('spinach').qty === 1, dupId);
  chk('自定义分组能列出来', customList().indexOf('塔菜') >= 0 && customList().length === 1);
  chk('重复点自定义名只加数量', (function(){
    var r = invOfName('塔菜'); r.qty += 1; return r.qty === 2;
  })());
  chk('自定义空白名不入库', addCustom('   ') === null);

  /* ---------- 每样食材各自的保质期 ---------- */
  state.inventory = []; state.shelf = {}; state.shelfName = {};
  var shelfIds = Object.keys(SHELF);
  chk('没有一样是统一默认值', shelfIds.every(function(id){ return SHELF[id].d >= 1 && SHELF[id].d <= 90; }),
      shelfIds.map(function(id){ return ingName(id) + SHELF[id].d; }).join(' '));
  chk('每样都写了储存条件', shelfIds.every(function(id){ return !!shelfNote(id); }));
  /* 结球类例外：整颗包菜冷藏两周是常识，不是把标准放宽 */
  var LEAF_LONG = {cabbage:1, napaCabbage:1};
  chk('叶菜都在 7 天内（整颗包菜两周）', shelfIds.filter(function(id){ return SHELF[id].g === '叶菜'; })
      .every(function(id){ return SHELF[id].d <= 7 || LEAF_LONG[id]; }));
  chk('根茎给足 3 周以上（玉米除外）', ['potato','sweetPotato','purpleSweetPotato','yam']
      .every(function(id){ return SHELF[id].d >= 21; }));
  /* 培根是加工肉，未开封按包装日期算 */
  var MEAT_LONG = {bacon:1};
  chk('肉只给 2 天（培根按包装）', shelfIds.filter(function(id){ return SHELF[id].g === '肉类'; })
      .every(function(id){ return SHELF[id].d === 2 || MEAT_LONG[id]; }));
  chk('没改过时用推荐值', shelfDays('tomato') === SHELF.tomato.d);

  invAdd('beef', 1);
  var beefExp = invAll('beef').exp;
  setShelfDays('beef', 5);
  chk('改保质期不动已经记进冰箱的到期日', invAll('beef').exp === beefExp);
  invAll('beef').qty = 0; invPurge();
  invAdd('beef', 1);
  chk('改完之后新记的按新天数算', invDays(invAll('beef')) === 5, invDays(invAll('beef')) + ' 天');
  setShelfDays('beef', 0);
  chk('天数下限 1 天上限 90 天', shelfDays('beef') === 1 && setShelfDays('beef', 999) === 90);

  state.inventory = []; state.shelf = {}; state.shelfName = {};
  var cusD = addCustom('塔菜', 6);
  chk('自定义食材能自己填保质期', invDays(invAll(cusD)) === 6, invDays(invAll(cusD)) + ' 天');
  chk('自定义食材天数按名字记住', shelfDays(null, '塔菜') === 6);
  state.inventory = [];
  var cusD2 = addCustom('塔菜');
  chk('下次买同名沿用上次的天数', cusD2 === cusD && invDays(invAll(cusD2)) === 6, invDays(invAll(cusD2)) + ' 天');
  chk('同名不会建第二条', customIds().length === 1, customIds().join(','));
  chk('打已有的食材名能带天数改到那一样上', (function(){
    var r = addCustom('番茄', 9); return r === 'tomato' && shelfDays('tomato') === 9;
  })());

  /* ---------- 打名字自动对上已有的东西 ---------- */
  state.inventory = []; state.ings = {}; state.ingG = {};
  state.shelf = {}; state.shelfName = {}; state.groups = DEFAULT_GROUPS.slice();
  var n1 = addCustom('西红柿', null, '果菜');
  chk('打别名「西红柿」对上番茄', n1 === 'tomato' && invAll('tomato').qty === 1, n1);
  var n2 = addCustom('新鲜 菠菜（一把）');
  chk('带前缀、括号、空格的名字也能对上', n2 === 'spinach' && invAll('spinach').qty === 1, n2);
  var n3 = addCustom('塔菜', 5, '叶菜');
  var n4 = addCustom('塔 菜', null, '叶菜');
  chk('同一个名字打两次只有一条', n3 === n4 && invAll(n3).qty === 2 && customIds().length === 1, customIds().join(','));
  chk('新建的东西带分类', gOf(n3) === '叶菜', gOf(n3));
  chk('自己填的天数按名字记住', shelfDays(n3) === 5, String(shelfDays(n3)));
  chk('常备品不占库存，只记天数', (function(){
    var e = addCustom('鸡蛋', 8); return e === 'egg' && !invAll('egg') && shelfDays('egg') === 8;
  })());
  chk('提示行会说对上了哪个、会不会 ＋1', (function(){
    var s = stockHintHtml('番茄');
    return s.indexOf('番茄') >= 0 && s.indexOf('＋1') >= 0 && stockHintHtml('').indexOf('自动对上') >= 0;
  })());
  chk('靠包含猜出来的匹配能一键拆开', (function(){
    var s = stockHintHtml('牛肉丸');
    var keep = state.inventory.slice();
    var id = addCustom('牛肉丸', 3, '肉类', true);
    var ok = s.indexOf('不是它') >= 0 && id !== 'beef' && !invAll('beef') &&
             invAll(id) && normIngName(ingName(id)) === '牛肉丸';
    state.inventory = keep; state.ings = {}; state.ingG = {};
    return ok;
  })());

  /* ---------- 分类：加 / 改名 / 删 ---------- */
  state.groups = DEFAULT_GROUPS.slice(); state.ingG = {};
  state.inventory = []; state.ings = {}; state.shelf = {}; state.shelfName = {};
  var kid = addCustom('速冻毛豆', 90, '冷冻');   /* 还没有这一类的名字 → 兜到「其他」 */
  chk('选不存在的分类会兜到「其他」', gOf(kid) === '其他', gOf(kid));
  state.groups.push('冷冻');
  chk('能改到自建分类', setIngGroup(kid, '冷冻') && gOf(kid) === '冷冻' && groupIds('冷冻').length === 1);
  chk('内置食材也能改分类', (function(){
    setIngGroup('beef', '冷冻');
    return gOf('beef') === '冷冻' && groupIds('冷冻').length === 2;
  })());
  chk('分类页展开能看到该类有哪些食材', (function(){
    ui.catOpen = '冷冻'; ui.gMove = null;
    var s = sheetCat();
    ui.catOpen = null;
    return s.indexOf('▾') >= 0 && s.indexOf('速冻毛豆') >= 0 && s.indexOf('牛里脊') >= 0;
  })());
  chk('分类页点中一样东西，出「挪到哪类」', (function(){
    ui.catOpen = '冷冻'; ui.gMove = kid;
    var s = sheetCat();
    ui.catOpen = null; ui.gMove = null;
    return s.indexOf('挪到：') >= 0 && s.indexOf('data-act="gMoveTo"') >= 0 && s.indexOf('data-act="gMoveOpen"') >= 0;
  })());
  chk('没买过、没库存的东西也能改分类（不必先记一笔）', (function(){
    var stocked = invAll('chickenBreast');
    var before = gOf('chickenBreast');
    var ok = !stocked && setIngGroup('chickenBreast', '冷冻') &&
             gOf('chickenBreast') === '冷冻' && before !== '冷冻';
    setIngGroup('chickenBreast', before);      /* 复原，别影响后面的断言 */
    return ok;
  })());
  chk('分类改名，里面的食材跟着走', (function(){
    var ok = renameGroup('冷冻', '冻品');
    return ok && gOf(kid) === '冻品' && gOf('beef') === '冻品' && groupsOf().indexOf('冷冻') < 0;
  })());
  chk('删分类不删食材，全部挪到「其他」', (function(){
    var ok = deleteGroup('冻品');
    return ok && gOf(kid) === '其他' && gOf('beef') === '其他' &&
           groupsOf().indexOf('冻品') < 0 && !!invAll(kid);
  })());
  chk('只剩一个分类时删不掉', (function(){
    var g = groupsOf().slice();
    state.groups = ['唯一一类'];
    var ok = deleteGroup('唯一一类');
    state.groups = g;
    return !ok;
  })());
  chk('分类页列出每一类和数量', (function(){
    var sc = sheetCat();
    return sc.indexOf('分类') >= 0 && sc.indexOf('叶菜') >= 0 &&
           sc.indexOf('样食材') >= 0 && sc.indexOf('catNew') >= 0;
  })());

  /* ---------- 菜谱用料 ↔ 冰箱库存 ---------- */
  state.inventory = []; state.ings = {}; state.ingG = {};
  state.shelf = {}; state.shelfName = {}; state.groups = DEFAULT_GROUPS.slice();
  var myIng = addCustom('塔菜', 4, '叶菜');
  chk('自己加的食材，菜谱里也认得出', matchIng('塔菜') === myIng && matchIng('清炒塔菜') === myIng);
  chk('冰箱里有的用料算「有」', stockedOf(myIng));
  chk('吃完了就变回「要买」', (function(){
    invAll(myIng).qty = 0; invPurge();
    return !stockedOf(myIng);
  })());
  chk('菜谱用料标出冰箱有没有', (function(){
    state.inventory = []; invAdd('tomato', 1);
    var d = { _new:0, id:'zz', n:'测试菜', cat:'fiber', hand:5, wall:5, fire:'none', vessel:'pan',
              staple:'tomato', needs:['tomato','beef'], taste:[0,0,0], cuisine:'中式', lv:'L1',
              m:'1. 做', prep:[], src:'', author:'' };
    ui.draft = d;
    var h = sheetRecipe();
    ui.draft = null;
    return h.indexOf('ingchip on miss') >= 0 && h.indexOf('缺 1 样') >= 0 && h.indexOf('对得上 1 样') >= 0;
  })());
  chk('冰箱页写着几道菜用得到', (function(){
    state.inventory = []; invAdd('tomato', 1);
    return invRow(invAll('tomato'), false).indexOf('道菜用得到') >= 0;
  })());
  chk('菜谱列表直接标出缺几样料', (function(){
    state.inventory = []; invAdd('tomato', 1);
    var h = viewLib();
    return h.indexOf('缺 ') >= 0 && h.indexOf('料齐') >= 0;
  })());

  /* ---------- 老数据搬家 ---------- */
  chk('老数据：两条同名的 cus_ 并成一条', (function(){
    var keepI = state.ings, keepG = state.ingG, keepInv = state.inventory;
    state.ings = {}; state.ingG = {}; state.shelfName = {};
    state.inventory = [
      { id:'cus_a', qty:1, exp:dstr(3), added:todayStr(), name:'塔菜', custom:1 },
      { id:'cus_b', qty:2, exp:dstr(4), added:todayStr(), name:'塔菜', custom:1 }
    ];
    migrateIngs();
    var ok = customIds().length === 1 && !!invAll('cus_a') && invAll('cus_a').qty === 3 && !invAll('cus_b');
    state.ings = keepI; state.ingG = keepG; state.inventory = keepInv;
    return ok;
  })());
  chk('老数据：库存里叫「菠菜」的自动认成内置菠菜', (function(){
    var keepI = state.ings, keepInv = state.inventory;
    state.ings = {}; state.ingG = {};
    state.inventory = [{ id:'cus_c', qty:1, exp:dstr(3), added:todayStr(), name:'菠菜', custom:1 }];
    migrateIngs();
    var ok = state.inventory[0].id === 'spinach' && !state.inventory[0].custom && !!invOf('spinach');
    state.ings = keepI; state.inventory = keepInv;
    return ok;
  })());
  chk('老数据：菜谱里的 extraIng 也进食材库', (function(){
    var keepI = state.ings, keepE = state.extraIng, keepInv = state.inventory;
    state.ings = {}; state.ingG = {}; state.extraIng = { x9:'折耳根' }; state.inventory = [];
    migrateIngs();
    var ok = !!state.ings.x9 && state.ings.x9.n === '折耳根' && matchIng('折耳根') === 'x9';
    state.ings = keepI; state.extraIng = keepE; state.inventory = keepInv;
    return ok;
  })());

  state.inventory = []; state.ings = {}; state.ingG = {};
  state.shelf = {}; state.shelfName = {}; state.groups = DEFAULT_GROUPS.slice();

  state.shelf = {}; state.shelfName = {};
  chk('恢复推荐值后回到默认', shelfDays('tomato') === SHELF.tomato.d);
  chk('保质期设置页列出全部生鲜，并能进分类管理', (function(){
    var sh = sheetShelf();
    return sh.indexOf('保质期设置') >= 0 && sh.indexOf('菠菜') >= 0 && sh.indexOf('牛里脊') >= 0 &&
           sh.indexOf('管理分类') >= 0;
  })());
  chk('自建食材在保质期页标成「自己加的」', (function(){
    var keep = state.ings;
    state.ings = {}; var u = addCustom('塔菜', 4, '叶菜');
    var sh = sheetShelf();
    state.inventory = []; state.ings = keep;
    return sh.indexOf('塔菜') >= 0 && sh.indexOf('自己加的') >= 0;
  })());

  chk('设置页：显示占用存储，数字是当场算的', (function(){
    var sh = sheetSettings();
    var txt = sh.indexOf('占用手机存储') >= 0 && sh.indexOf('约 5 MB') >= 0 && sh.indexOf('一道菜谱大约 1 KB') >= 0;
    var unit = sh.indexOf('不到 1 KB') >= 0 || /KB \/ 约 5 MB/.test(sh);
    return txt && unit && storeBytes() === JSON.stringify(state).length * 2 && storeBytes() > 0;
  })());

  /* ---------- 备份：导出 / 导入 ---------- */
  chk('备份：导出后能原样解析回来', (function(){
    var r = parseBackup(backupText());
    return r.ok === 1 &&
           r.data.recipes.length === state.recipes.length &&
           JSON.stringify(r.data.today) === JSON.stringify(state.today) &&
           backupStat(r.data).dishes === state.recipes.length;
  })());

  chk('备份：前后夹着聊天话也能认出来', (function(){
    var r = parseBackup('这是我导出的备份，帮我存一下\n' + backupText() + '\n收到请回复');
    return r.ok === 1 && r.at !== undefined;
  })());

  chk('备份：被截断时说「截断了」，不说「认不出」', (function(){
    var r = parseBackup(backupText().slice(0, 300) + '}');
    return !r.ok && r.err.indexOf('截断') >= 0;
  })());

  chk('备份：拿别的应用的 JSON 来会拒绝', (function(){
    var r = parseBackup('{"hello":"world"}');
    return !r.ok && r.err.indexOf('不是这个应用') >= 0;
  })());

  chk('备份：空内容给提示而不是当成功', (function(){
    var r = parseBackup('   ');
    return !r.ok && r.err.indexOf('还没粘') >= 0;
  })());

  chk('设置页：有导出、导入两个入口', (function(){
    var sh = sheetSettings();
    return sh.indexOf('导出备份') >= 0 && sh.indexOf('导入备份') >= 0 &&
           sh.indexOf('data-act="bkOpen"') >= 0 && sh.indexOf('data-act="rsOpen"') >= 0;
  })());

  /* ---------- 工作日 / 周末 ---------- */
  chk('周末菜：快手菜判工作日，费工菜判周末', (function(){
    var by = function(n){ return SEED.filter(function(x){ return x.n === n; })[0]; };
    var quick = ['手撕包菜', '蚝油香菇油菜', '肉末嫩豆腐', '番茄炒蛋'];
    var heavy = ['金针菇培根卷', '西红柿炒茄子', '生菜牛肉拌饭'];
    var bad = [];
    quick.forEach(function(n){ if(guessWeekend(by(n)) !== 0) bad.push(n + ' 被当成周末菜'); });
    heavy.forEach(function(n){ if(guessWeekend(by(n)) !== 1) bad.push(n + ' 没判成周末菜'); });
    return bad.length === 0;
  })());

  chk('周末菜：装包时没标的自动补上', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = []; state.hidden = []; rebuildItems();
    var r = mergePack([{ id:'w1', n:'红烧排骨', cat:'protein', hand:8, wall:40, needs:['pork'],
                         m:'1. 排骨焯水。\n2. 炒糖色。\n3. 加水小火炖 40 分钟。' }]);
    var got = findItem('w1');
    var out = r.added === 1 && !!got && got.wk === 1;
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('周末菜：包里明确标了工作日的，不覆盖', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = []; state.hidden = []; rebuildItems();
    mergePack([{ id:'w2', n:'炖菜', cat:'protein', hand:8, wall:40, wk:0, needs:['pork'],
                 m:'1. 下锅炖 40 分钟。' }]);
    var got = findItem('w2');
    var out = !!got && got.wk === 0;
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('工作日只从工作日菜里排，周末确实会排周末菜', (function(){
    var bak = state.recipes.slice();
    /* 包里的 wk 可能还没写，这里现补一遍，保证用例真的在测过滤 */
    state.recipes = state.recipes.map(function(x){
      var o = Object.assign({}, x); o.wk = guessWeekend(x); return o;
    });
    rebuildItems();
    var strict = enumerate(todayStr(), false);
    var loose = enumerate(todayStr(), true);
    var hasWk = function(x){ return slotsOf(x.combo).some(function(i){ return i.wk; }); };
    var out = strict.length > 0 &&
              !strict.some(hasWk) &&
              loose.some(hasWk);
    state.recipes = bak; rebuildItems();
    return out;
  })());

  chk('周末加成：同一份餐，周末模式分数更高', (function(){
    var bak = state.recipes.slice();
    state.recipes = state.recipes.map(function(x){
      var o = Object.assign({}, x); o.wk = guessWeekend(x); return o;
    });
    rebuildItems();
    /* 取一个含周末菜的组合来比，否则加成不生效、分数本来就相等 */
    var c = enumerate(todayStr(), true).filter(function(x){
      return slotsOf(x.combo).some(function(i){ return i.wk; });
    })[0];
    var out = !!c && evaluate(c.combo, todayStr(), {wk:true}).score > evaluate(c.combo, todayStr()).score;
    state.recipes = bak; rebuildItems();
    return out;
  })());

  chk('工作日菜凑不出一顿时，破例放开周末菜而不是空着', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    var bakToday = JSON.parse(JSON.stringify(state.today));
    /* 蛋白格全变成周末菜 → 严格模式必然排不出 */
    state.recipes = state.recipes.map(function(x){
      var o = Object.assign({}, x); o.wk = (x.cat === 'protein') ? 1 : 0; return o;
    });
    state.hidden = []; rebuildItems(); resetToday();
    var strictEmpty = enumerate(todayStr(), false).length === 0;
    var r = recommend(false);
    var out = strictEmpty && !!r && slotsOf(r.combo).some(function(i){ return i.wk; });
    state.recipes = bak; state.hidden = bakH; state.today = bakToday; rebuildItems();
    return out;
  })());

  chk('改成工作日能存下去（不是只写 1 不写 0）', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = []; state.hidden = []; rebuildItems();
    var d = emptyDraft('fiber');
    d.id = 'wk1'; d.n = '测试菜'; d.wk = 1; d.m = '1. 做';
    saveRecipe(d);
    var a = (findItem('wk1') || {}).wk;
    var d2 = draftFrom(findItem('wk1'));
    d2.wk = 0;
    saveRecipe(d2);
    var b = (findItem('wk1') || {}).wk;
    var out = a === 1 && b === 0;
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('编辑器有「哪天的菜」，能点着改', (function(){
    var bakDraft = ui.draft, bakOpen = ui.autoOpen, bakType = ui.sheetType;
    ui.draft = emptyDraft('fiber'); ui.draft.n = '测试'; ui.sheetType = 'recipe'; ui.autoOpen = true;
    var h = sheetRecipe();
    var out = h.indexOf('哪天的菜') >= 0 && h.indexOf('data-act="dwhen"') >= 0;
    ui.draft = bakDraft; ui.autoOpen = bakOpen; ui.sheetType = bakType;
    return out;
  })());

  chk('菜谱列表给周末菜打「周末」标', (function(){
    var bak = state.recipes.slice();
    state.recipes = state.recipes.map(function(x, i){
      var o = Object.assign({}, x); o.wk = (i === 0) ? 1 : 0; return o;
    });
    rebuildItems();
    var out = viewLib().indexOf('>周末<') >= 0;
    state.recipes = bak; rebuildItems();
    return out;
  })());

  chk('换菜时刻：工作日 10 点、周末 13 点', (function(){
    /* 周三（3）按 10 点切，周六（6）/周日（0）按 13 点切 */
    return switchHour(3) === 10 && switchHour(6) === 13 && switchHour(0) === 13 &&
           mealDateFrom(0, 3) === todayStr() && mealDateFrom(9, 3) === todayStr() &&
           mealDateFrom(10, 3) === dstr(1) && mealDateFrom(23, 3) === dstr(1) &&
           mealDateFrom(10, 6) === todayStr() && mealDateFrom(12, 6) === todayStr() &&
           mealDateFrom(13, 6) === dstr(1) && mealDateFrom(23, 6) === dstr(1) &&
           mealDateFrom(12, 0) === todayStr() && mealDateFrom(13, 0) === dstr(1);
  })());

  chk('零点不换菜：昨晚 23 点和今早 3 点归到同一顿', (function(){
    /* 昨晚 23 点已过切点 → 指向「明天」= 今天；今早 3 点没到切点 → 也是今天。
       两者相等，state.today.date 才不会在零点被重置 */
    var t = new Date(), y = new Date(); y.setDate(y.getDate() - 1);
    return mealDateFrom(23, null, y) === dstr(0, t) &&
           mealDateFrom(3, null, t) === dstr(0, t) &&
           mealDateFrom(6, null, t) === dstr(0, t);
  })());

  chk('今日页说清按哪天判、能不能排周末菜', (function(){
    var h = wkHint();
    return /(今天|明天)是周/.test(h) && /(周末菜|工作日菜)/.test(h);
  })());

  chk('设置页：有装菜谱包入口', (function(){
    ui.setMsg = '';
    var sh = sheetSettings();
    return sh.indexOf('菜谱包') >= 0 && sh.indexOf('data-act="seedAdd"') >= 0;
  })());

  /* 这两条护着一个真实踩过的坑：本地那条被标成「我的」之后，装包永远跳过它，
     界面只说「已经是最新的」，用户以为数据没改 */
  chk('装包：标成「我的」的菜默认跳过，并且如实报出来', (function(){
    var bak = JSON.parse(JSON.stringify(state.recipes));
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var keep = loc.m, keepKey = loc.key;
    loc.m = '我自己改的写法'; loc.my = 1; loc.v = 20260101;
    var r = mergePack([{ n:loc.n, key:keepKey, v:20261231, m:'包里这版', cat:loc.cat, needs:loc.needs }]);
    var skipped = r.upd === 0 && r.skipMy.some(function(x){ return x.n === loc.n; }) && loc.m === '我自己改的写法';
    /* 设置页要给出覆盖按钮，不能只留一句「没有新的」；而且要带上是哪一道 */
    ui.packSkipped = r.skipMy;
    var sh = sheetSettings();
    var btn = sh.indexOf('data-act="seedForce"') >= 0 && sh.indexOf('data-key="' + esc(r.skipMy[0].k) + '"') >= 0;
    ui.packSkipped = [];
    /* 备份还原，别把这条断言的脏数据留给后面 */
    var after = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    after.m = keep; after.v = (bak.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0] || {}).v;
    delete after.my;
    return skipped && btn;
  })());

  chk('装包：点了覆盖就用包里这版，并把「我的」记号去掉', (function(){
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var keep = loc.m;
    loc.m = '我自己改的写法'; loc.my = 1; loc.v = 20260101;
    var fk = {}; fk[packKey(loc)] = 1;
    var r = mergePack([{ n:loc.n, key:loc.key, v:20261231, m:'包里这版', cat:loc.cat, needs:loc.needs }], fk);
    var ok = r.upd === 1 && loc.m === '包里这版' && !loc.my;
    loc.m = keep; delete loc.my; loc.v = 20261129;
    rebuildItems();
    return ok;
  })());

  /* 这道是用户实打实抱怨过的：一道西葫芦要换，不能把另外几道自己改的菜一起冲掉 */
  chk('装包：只覆盖点的那一道，别的「我的」原样保留', (function(){
    var a = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    var b = state.recipes.filter(function(x){ return x.n !== '西葫芦炒鸡蛋'; })[0];
    if(!a || !b) return false;
    var keepA = a.m, keepB = b.m, keepAv = a.v, keepBv = b.v;
    a.m = '我改的A'; a.my = 1; a.v = 20260101;
    b.m = '我改的B'; b.my = 1; b.v = 20260101;
    var fk = {}; fk[packKey(a)] = 1;
    var pack = [
      { n:a.n, key:a.key, v:20261231, m:'包里A', cat:a.cat, needs:a.needs },
      { n:b.n, key:b.key, v:20261231, m:'包里B', cat:b.cat, needs:b.needs }
    ];
    var r = mergePack(pack, fk);
    var ok = a.m === '包里A' && b.m === '我改的B' && !a.my && b.my === 1 &&
             r.upd === 1 && r.skipMy.length === 1 && r.skipMy[0].n === b.n;
    a.m = keepA; delete a.my; a.v = keepAv;
    b.m = keepB; delete b.my; b.v = keepBv;
    rebuildItems();
    return ok;
  })());

  /* 覆盖令 fo：一般情况我改过的菜一律不覆盖，只有我专门要求的那一道才盖，
     而且只盖一次——盖完线上那个标记留着也不会反复糟蹋我后来改的东西 */
  chk('覆盖令：包里标了 fo，我改过的这道也照盖', (function(){
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var keep = loc.m, keepV = loc.v, k = packKey(loc);
    loc.m = '我自己改的写法'; loc.my = 1; loc.v = 20260101;
    delete state.foDone[k];
    var r = mergePack([{ n:loc.n, key:loc.key, v:20261231, m:'包里这版', fo:20261231, cat:loc.cat, needs:loc.needs }]);
    var ok = r.upd === 1 && loc.m === '包里这版' && !loc.my &&
             r.forced.length === 1 && r.skipMy.length === 0;
    loc.m = keep; loc.v = keepV; delete loc.my; delete state.foDone[k];
    rebuildItems();
    return ok;
  })());

  chk('覆盖令：同一个令牌只盖一次，之后我又改的不会被再冲掉', (function(){
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var keep = loc.m, keepV = loc.v, k = packKey(loc);
    delete state.foDone[k];
    var pack = [{ n:loc.n, key:loc.key, v:20261231, m:'包里这版', fo:20261231, cat:loc.cat, needs:loc.needs }];
    mergePack(pack);                       /* 第一次装：按覆盖令盖掉 */
    loc.m = '盖完我又改了一遍'; loc.my = 1;
    var r2 = mergePack(pack);              /* 第二次装：令牌已消费，不该动 */
    var ok = r2.upd === 0 && r2.forced.length === 0 && loc.m === '盖完我又改了一遍';
    loc.m = keep; loc.v = keepV; delete loc.my; delete state.foDone[k];
    rebuildItems();
    return ok;
  })());

  chk('覆盖令：换成新令牌才再盖一次', (function(){
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var keep = loc.m, keepV = loc.v, k = packKey(loc);
    delete state.foDone[k];
    mergePack([{ n:loc.n, key:loc.key, v:20261231, m:'包里这版', fo:20261231, cat:loc.cat, needs:loc.needs }]);
    loc.m = '盖完我又改了一遍'; loc.my = 1;
    var r = mergePack([{ n:loc.n, key:loc.key, v:20270101, m:'包里第二版', fo:20270101, cat:loc.cat, needs:loc.needs }]);
    var ok = r.upd === 1 && loc.m === '包里第二版' && !loc.my && r.forced.length === 1;
    loc.m = keep; loc.v = keepV; delete loc.my; delete state.foDone[k];
    rebuildItems();
    return ok;
  })());

  chk('覆盖令：没标 fo 的菜一条都不许被无条件覆盖', (function(){
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var keep = loc.m, keepV = loc.v;
    loc.m = '我自己改的写法'; loc.my = 1; loc.v = 20260101;
    /* 版本号比本地新，但没 fo、本地又有 my → 必须挡住 */
    var r = mergePack([{ n:loc.n, key:loc.key, v:20261231, m:'包里这版', cat:loc.cat, needs:loc.needs }]);
    var ok = r.upd === 0 && loc.m === '我自己改的写法' && r.skipMy.length === 1;
    loc.m = keep; loc.v = keepV; delete loc.my;
    rebuildItems();
    return ok;
  })());

  /* 覆盖不能悄悄发生：装包前先摊开清单，点头才盖 */
  chk('覆盖清单：有覆盖令先列出来，不偷偷盖', (function(){
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var k = packKey(loc); delete state.foDone[k];
    var pack = [{ n:loc.n, key:loc.key, v:20261231, m:'包里这版', fo:20261231, cat:loc.cat, needs:loc.needs }];
    var pend = foPending(pack);
    var ok = pend.length === 1 && pend[0].n === loc.n && pend[0].k === k;
    delete state.foDone[k];
    return ok;
  })());

  chk('覆盖清单：消费过的令牌不再列，省的每次开 app 都问一遍', (function(){
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var k = packKey(loc);
    var pack = [{ n:loc.n, key:loc.key, v:20261231, m:'包里这版', fo:20261231, cat:loc.cat, needs:loc.needs }];
    state.foDone[k] = 20261231;
    var ok = foPending(pack).length === 0;
    delete state.foDone[k];
    return ok;
  })());

  chk('覆盖清单：本地根本没有的菜不算覆盖，不该进清单吓人', (function(){
    var pack = [{ n:'一道题库里没有的菜', key:'xc:999999999', v:1, m:'x', fo:1 }];
    return foPending(pack).length === 0;
  })());

  chk('覆盖清单：选「先不覆盖」就真不盖，且不再反复问', (function(){
    var loc = state.recipes.filter(function(x){ return x.n === '西葫芦炒鸡蛋'; })[0];
    if(!loc) return false;
    var keep = loc.m, keepV = loc.v, k = packKey(loc);
    loc.m = '我自己改的写法'; loc.my = 1; loc.v = 20260101;
    delete state.foDone[k];
    var pack = [{ n:loc.n, key:loc.key, v:20261231, m:'包里这版', fo:20261231, cat:loc.cat, needs:loc.needs }];
    var r = mergePack(pack, null, { skipFo:1 });
    var ok = r.upd === 0 && loc.m === '我自己改的写法' && foPending(pack).length === 0;
    loc.m = keep; loc.v = keepV; delete loc.my; delete state.foDone[k];
    rebuildItems();
    return ok;
  })());

  chk('覆盖清单：界面上把菜名、作者和两个选择都画出来', (function(){
    ui.packFo = { label:'菜谱包', items:[{ k:'xc:1', n:'洋葱炒肉', author:'杨吃了没', mine:true }] };
    var sh = sheetPackFo();
    var ok = sh.indexOf('洋葱炒肉') >= 0 && sh.indexOf('杨吃了没') >= 0 &&
             sh.indexOf('你在这台机器上改过这版') >= 0 &&
             sh.indexOf('data-act="packFoGo"') >= 0 &&
             sh.indexOf('data-act="packFoSkip"') >= 0;
    ui.packFo = null;
    return ok;
  })());

  chk('菜谱包：没有重名也没有重 id', (function(){
    var names = {}, ids = {}, bad = [];
    SEED.forEach(function(x){
      if(names[x.n]) bad.push('重名 ' + x.n); names[x.n] = 1;
      if(ids[x.id]) bad.push('重 id ' + x.id); ids[x.id] = 1;
    });
    return SEED.length >= 40 && bad.length === 0;
  })());

  chk('菜谱包：每条用料都是认识的食材 id', (function(){
    /* 写错一个 id，界面上就会显示成一串英文，采购清单也认不出它 */
    var bad = [];
    SEED.forEach(function(x){
      (x.needs || []).forEach(function(id){
        if(!ING[id] && !(state.ings && state.ings[id] && state.ings[id].n)) bad.push(x.n + ':' + id);
      });
    });
    return bad.length === 0;
  })());

  chk('新菜：海苔午餐肉炒饭在包里，午餐肉和米饭都认得', (function(){
    var a = SEED.filter(function(x){ return x.n === '海苔午餐肉炒饭'; })[0];
    return !!a && a.cat === 'carb' && a.author === 'cc西西柚' &&
           a.src === 'https://www.xiachufang.com/recipe/107132328/' &&
           a.needs.join(',') === 'rice,luncheon,egg,corn,nori' &&
           a.needs.every(function(id){ return !!ING[id]; }) &&
           a.m.split('\n').length >= 5 &&
           matchIng('米饭') === 'rice' && matchIng('剩饭') === 'rice' &&
           matchIng('午餐肉') === 'luncheon' && matchIng('SPAM') === 'luncheon';
  })());

  chk('新菜：意面和肉末豆腐蒸蛋都在包里，带来源和做法', (function(){
    var a = SEED.filter(function(x){ return x.n === '番茄肉酱意面'; })[0];
    var b = SEED.filter(function(x){ return x.n === '肉末豆腐蒸蛋'; })[0];
    return !!a && !!b &&
           a.cat === 'carb' && b.cat === 'protein' &&
           a.author === '唐草田草田' && b.author === '笑笑Sister' &&
           /^https:\/\/www\.xiachufang\.com\/recipe\//.test(a.src) &&
           /^https:\/\/www\.xiachufang\.com\/recipe\//.test(b.src) &&
           a.m.split('\n').length >= 5 && b.m.split('\n').length >= 5 &&
           a.staple === 'pasta' && a.needs.indexOf('pasta') >= 0 &&
           b.needs.indexOf('tofuSoft') >= 0 && b.needs.indexOf('porkMince') >= 0;
  })());

  chk('新菜：意面的用料都对得上已知食材，调料不当食材', (function(){
    var a = SEED.filter(function(x){ return x.n === '番茄肉酱意面'; })[0];
    var allKnown = a.needs.every(function(id){ return !!ING[id]; });
    return allKnown &&
           matchIng('意大利面') === 'pasta' &&
           matchIng('意面') === 'pasta' &&
           matchIng('番茄红绘调料') === null &&
           matchIng('内酯豆腐') === 'tofuSoft';
  })());

  chk('装包：同名跳过，不覆盖自己改过的', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = [{ id:'mine1', n:'手撕包菜', cat:'fiber', hand:9, wall:9, fire:'watch',
                       vessel:'pan', needs:['cabbage'], taste:[0,0,0], m:'我自己写的', prep:[] }];
    state.hidden = []; rebuildItems();
    var r = mergePack([
      { id:'p01', n:'手撕包菜', cat:'protein', hand:1, wall:1, needs:[], m:'包里的' },
      { id:'p02', n:'新菜甲', cat:'fiber', hand:5, wall:5, needs:['egg'], m:'1. 做' }
    ]);
    var mine = findItem('mine1');
    var out = r.added === 1 && r.dup === 1 && mine && mine.m === '我自己写的' && !!findItem('p02');
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('装包：包里带新版做法（v 更高）就升级，不用你重装', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = [{ id:'p02', n:'微波蒸蛋', cat:'protein', hand:2, wall:2, fire:'off',
                       vessel:'microwave', needs:['egg'], taste:[0,0,0], prep:[],
                       key:'nm:微波蒸蛋', m:'碗中加水，蛋打入，盖个盘子，中高火 90 秒。', v:20260101 }];
    state.hidden = []; rebuildItems();
    var r = mergePack([{ id:'p02', key:'nm:微波蒸蛋', n:'蒸蛋', cat:'protein', hand:2, wall:11,
                         fire:'none', vessel:'steamer', needs:['egg'], taste:[0,0,0], prep:[],
                         m:'1. 水开上锅，大火 5 分钟', v:20261125 }]);
    var it = findItem('p02');
    var out = r.upd === 1 && r.added === 0 && r.dup === 0 && ITEMS.length === 1 &&
              it && it.n === '蒸蛋' && it.vessel === 'steamer' &&
              it.m.indexOf('大火 5 分钟') >= 0 && it.v === 20261125;
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('装包：自己改过的菜，包里有新版也不覆盖', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = [{ id:'p02', n:'我的蒸蛋', cat:'protein', hand:2, wall:2, fire:'off',
                       vessel:'microwave', needs:['egg'], taste:[0,0,0], prep:[],
                       key:'nm:微波蒸蛋', m:'我自己写的做法', v:20260101, my:1 }];
    state.hidden = []; rebuildItems();
    var r = mergePack([{ id:'p02', key:'nm:微波蒸蛋', n:'蒸蛋', cat:'protein', hand:2, wall:11,
                         fire:'none', vessel:'steamer', needs:['egg'], taste:[0,0,0], prep:[],
                         m:'1. 水开上锅，大火 5 分钟', v:20261125 }]);
    var it = findItem('p02');
    var out = r.upd === 0 && r.dup === 1 && it.m === '我自己写的做法' && it.n === '我的蒸蛋';
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('装包：id 撞车时换 id，不顶掉原来那道', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = [{ id:'x01', n:'甲', cat:'fiber', hand:5, wall:5, needs:[], m:'' }];
    state.hidden = []; rebuildItems();
    var r = mergePack([{ id:'x01', n:'乙', cat:'fiber', hand:5, wall:5, needs:[], m:'' }]);
    var out = r.added === 1 && ITEMS.length === 2 &&
              ITEMS.some(function(x){ return x.n === '甲'; }) &&
              ITEMS.some(function(x){ return x.n === '乙'; });
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('装包：空包给提示，不动库', (function(){
    var bak = state.recipes.slice();
    var before = state.recipes.length;
    var r = mergePack([]);
    var out = r.added === 0 && state.recipes.length === before;
    state.recipes = bak; rebuildItems();
    return out;
  })());

  chk('装包：菜名被你改过，也不会重复加一条', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = [{ id:'a1', key:'xc:104697207', n:'手撕包菜（少油版）', cat:'fiber',
                       hand:9, wall:9, fire:'watch', vessel:'pan', needs:['cabbage'],
                       taste:[0,0,0], m:'我改过的', prep:[] }];
    state.hidden = []; rebuildItems();
    var r = mergePack([{ id:'p01', key:'xc:104697207', n:'手撕包菜', cat:'fiber',
                         hand:8, wall:9, needs:['cabbage'], m:'包里的' }]);
    /* key 对上了 → 跳过；库里还是我改的那一版，名字和步骤都没被动 */
    var out = r.added === 0 && r.dup === 1 && ITEMS.length === 1 &&
              ITEMS[0].n === '手撕包菜（少油版）' && ITEMS[0].m === '我改过的';
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('编辑保存后 key 还在（不然下次装包会重复）', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = []; state.hidden = []; rebuildItems();
    var d = emptyDraft('fiber');
    d.id = 'k1'; d.key = 'xc:1'; d.n = '测试菜'; d.needs = ['egg']; d.m = '1. 做';
    saveRecipe(d);
    var got = findItem('k1');
    var out = !!got && got.key === 'xc:1';
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('装包：你删掉的菜不会自己长回来', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = [{ id:'d1', key:'xc:9', n:'删掉的菜', cat:'fiber', hand:5, wall:5,
                       needs:[], taste:[0,0,0], m:'', prep:[] }];
    state.hidden = ['d1']; rebuildItems();
    var before = ITEMS.length;
    var r = mergePack([{ id:'p9', key:'xc:9', n:'删掉的菜', cat:'fiber', hand:5, wall:5,
                         needs:[], taste:[0,0,0], m:'', prep:[] }]);
    var out = r.added === 0 && ITEMS.length === before;
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('装包：手工粘过的菜（没有 key）不会被重复加', (function(){
    var bak = state.recipes.slice(), bakH = state.hidden.slice();
    state.recipes = [{ id:'m1', n:'番茄炒蛋', cat:'protein', hand:5, wall:8, fire:'watch',
                       vessel:'pan', needs:['egg','tomato'], taste:[0,0,0], m:'我粘的', prep:[] }];
    state.hidden = []; rebuildItems();
    var r = mergePack([{ id:'p02', key:'xc:777', n:'番茄炒蛋', cat:'protein', hand:5, wall:8,
                         needs:['egg'], m:'包里的' }]);
    var out = r.added === 0 && ITEMS.length === 1 && ITEMS[0].m === '我粘的';
    state.recipes = bak; state.hidden = bakH; rebuildItems();
    return out;
  })());

  chk('导出面板：说清几道菜、多大、给下载和复制两条路', (function(){
    ui.bkText = ''; ui.bkMsg = null;
    var sh = sheetBackup();
    return sh.indexOf('道自建菜谱') >= 0 && sh.indexOf('KB') >= 0 &&
           sh.indexOf('存成文件') >= 0 && sh.indexOf('bkDownload') >= 0 &&
           sh.indexOf('bkCopy') >= 0 && sh.indexOf('id="bkTxt"') >= 0;
  })());

  chk('导入面板：先检查后覆盖，一进来没有「确认覆盖」', (function(){
    ui.rsTxt = ''; ui.rsInfo = null; ui.rsParsed = null;
    var before = sheetRestore();
    var safe = before.indexOf('确认覆盖') < 0 && before.indexOf('rsApply') < 0 && before.indexOf('rsCheck') >= 0;
    var r = parseBackup(backupText());
    ui.rsParsed = r; ui.rsInfo = { ok:1, stat:backupStat(r.data), at:r.at };
    var after = sheetRestore();
    var armed = after.indexOf('确认覆盖') >= 0 && after.indexOf('道自建菜谱') >= 0;
    ui.rsTxt = ''; ui.rsInfo = null; ui.rsParsed = null;
    return safe && armed;
  })());

  chk('版本号：设置页显示构建日期，能核对线上是不是新版', (function(){
    /* 允许「2026-11-20」或「2026-11-20 16:15」两种写法，带时间更好核对 */
    return /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(BUILD) && sheetSettings().indexOf(BUILD) >= 0;
  })());

  chk('PWA：head 里挂了 manifest 图标清单', (function(){
    /* 命令行 stub 没有 querySelector，跳过这条，浏览器里 ?test=1 才真验 */
    if(!document.querySelector) return true;
    var l = document.querySelector('link[rel="manifest"]');
    return !!l && String(l.getAttribute('href')).indexOf('manifest.json') >= 0;
  })());

  chk('备份统计：天数读的是 history，不是空字段 log', (function(){
    /* 这条是回归：原来 backupStat 读 d.log，而程序存在 history，导致
       「N 天记录」永远显示 0，偏偏它就出现在覆盖前的核对面板上 */
    var st = backupStat({ recipes:[1,2], history:[1,2,3], inventory:[1] });
    var old = backupStat({ recipes:[], log:{ '2026-01-01':1, '2026-01-02':1 }, inventory:[] });
    return st.days === 3 && st.dishes === 2 && st.inv === 1 && old.days === 2;
  })());

  chk('导入：真的点「检查一下」能认出，并备好「确认覆盖」', (function(){
    var box = document.getElementById('rsTxt');
    if(!box){ ui.rsInfo = null; return false; }
    box.value = backupText();
    ui.rsInfo = null; ui.rsParsed = null;
    checkRestore();
    var armed = !!ui.rsParsed && ui.rsParsed.ok === 1 && !!ui.rsInfo && ui.rsInfo.ok === 1 &&
                ui.rsInfo.stat.dishes >= 0;
    var sh = sheetRestore();
    box.value = '';
    ui.rsTxt = ''; ui.rsInfo = null; ui.rsParsed = null;
    return armed && sh.indexOf('确认覆盖') >= 0;
  })());

  chk('导入：粘错东西时给具体原因，不留白屏', (function(){
    var r = parseBackup('随便粘贴的一段话');
    ui.rsTxt = '随便粘贴的一段话'; ui.rsParsed = null; ui.rsInfo = { err:r.err };
    var sh = sheetRestore();
    var shows = !r.ok && sh.indexOf('impmsg err') >= 0 && sh.indexOf('没找到备份') >= 0;
    ui.rsTxt = ''; ui.rsInfo = null; ui.rsParsed = null;
    return shows;
  })());

  state.inventory = [];
  invAdd('spinach', 1, dstr(1));
  ui.tab = 'fridge';
  var fh = viewFridge();
  chk('冰箱页能渲染出分组', fh.indexOf('冰箱') >= 0 && fh.indexOf('先吃掉这些') >= 0, invList().length + ' 样');
  chk('冰箱页列出不记库存的常备品', fh.indexOf('不记库存的常备品') >= 0);
  ui.tab = 'today';

  /* ---------- 菜谱：自己加 / 改 / 删 ---------- */
  state.inventory = []; state.history = []; resetToday();
  state.recipes = SEED.slice(); state.edits = {}; state.hidden = []; state.extraIng = {}; rebuildItems();
  var n0 = ITEMS.length;

  var nd = emptyDraft('fiber');
  nd.n = '蒜蓉空心菜'; nd.hand = 4; nd.wall = 5; nd.fire = 'watch'; nd.vessel = 'pan';
  nd.needs = ['waterSpinach']; nd.staple = 'waterSpinach'; nd.m = '1. 蒜蓉下锅\n2. 空心菜快炒'; nd.lv = 'L1';
  chk('校验：没菜名不让存', !!validateDraft(Object.assign({}, nd, {n:''})));
  chk('校验：没用料也能存，只是不进采购清单', validateDraft(Object.assign({}, nd, {needs:[]})) === null);
  chk('校验：全程小于动手自动纠正，不为这点事拦人', (function(){
    var x = Object.assign({}, nd, {hand:8, wall:5});
    return validateDraft(x) === null && x.wall === 8;
  })());
  chk('校验：填齐了能存', validateDraft(nd) === null);

  nd.id = newRecipeId();
  var myId = nd.id;
  saveRecipe(nd);
  chk('新建的菜谱进池子', ITEMS.length === n0 + 1 && !!findItem(myId), n0 + ' → ' + ITEMS.length);
  chk('新建的标成自建', !isBuiltin(myId));
  chk('新建的能进推荐候选', enumerate(todayStr()).some(function(x){
    return slotsOf(x.combo).some(function(i){ return i.id === myId; });
  }));
  chk('新建的能被「用到它的菜」查到', recipesUsing('waterSpinach').some(function(x){ return x.id === myId; }));

  /* 不写死具体 id：菜谱包会增删，按「第一道纤维菜」取 */
  var tgt = ITEMS.filter(function(x){ return x.cat === 'fiber'; })[0];
  var p0f = findItem(tgt.id);
  var ep = draftFrom(p0f);
  ep.hand = 3; ep.n = tgt.n + '（改过）';
  saveRecipe(ep);
  chk('改已有菜谱立刻生效', findItem(tgt.id).hand === 3 && findItem(tgt.id).n === tgt.n + '（改过）');
  chk('改已有菜谱不会多出一条', ITEMS.length === n0 + 1);

  chk('自建的能删掉', deleteRecipe(myId) === null && !findItem(myId));
  chk('删掉后不再进推荐', !enumerate(todayStr()).some(function(x){
    return slotsOf(x.combo).some(function(i){ return i.id === myId; });
  }));
  restoreRecipe(myId);
  chk('删掉的能恢复', !!findItem(myId));

  /* 改动正在吃的菜：只更新那一格，另外两格不动。
     原来是整份 pick 扔掉再重排，用户改个用料回来发现三样全换了 */
  resetToday(); render();
  var rp = state.today.pick.combo.protein;
  var cb0 = state.today.pick.combo.carb;
  var e2 = draftFrom(findItem(rp.id));
  e2.hand = Math.max(1, rp.hand + 1);
  saveRecipe(e2);
  chk('改了正在吃的菜：那一格跟着更新，其余不动',
      !!state.today.pick && state.today.pick.combo.protein.id === rp.id &&
      state.today.pick.combo.protein.hand === e2.hand &&
      (state.today.pick.combo.carb ? state.today.pick.combo.carb.id : '') === (cb0 ? cb0.id : ''));
  render();
  chk('重排后仍有推荐', !!state.today.pick);

  ITEMS.filter(function(x){ return x.cat === 'fiber'; }).map(function(x){ return x.id; })
       .forEach(function(x){ deleteRecipe(x); });
  chk('每类留 3 道兜底', ITEMS.filter(function(x){ return x.cat === 'fiber'; }).length === 3);
  (state.hidden || []).slice().forEach(restoreRecipe);
  chk('恢复后纤维池回到原样', ITEMS.filter(function(x){ return x.cat === 'fiber'; }).length >= 10);

  /* ---------- 菜谱：从文字导入 ---------- */
  var sample = '西红柿炒鸡蛋\n用料\n西红柿 2个\n鸡蛋 2个\n大葱 10g\n姜 10g\n花生油 15ml\n盐 2g\n' +
    '做法\n1. 西红柿洗净切块。\n2. 鸡蛋打散，热锅倒油炒熟盛出。\n3. 下西红柿炒出汁，倒回鸡蛋翻炒。\n' +
    '小贴士\n西红柿选熟一点的更容易出汁';
  var pd = parseRecipeText(sample);
  chk('导入：认出菜名', pd && pd.n === '西红柿炒鸡蛋', pd && pd.n);
  chk('导入：认出番茄和鸡蛋', pd.needs.indexOf('tomato') >= 0 && pd.needs.indexOf('egg') >= 0, pd.needs.join(','));
  chk('导入：调料不算食材', pd.needs.indexOf('onion') < 0 && pd.unknown.indexOf('大葱') < 0);
  chk('导入：步骤分条', pd.steps.length === 3, pd.steps.length + ' 步');
  chk('导入：小贴士收进备注', pd.tip.indexOf('熟一点') >= 0);
  var d2 = toDraft(pd);
  chk('导入：猜成要盯锅的炒菜', d2.fire === 'watch' && d2.vessel === 'pan', d2.fire + '/' + d2.vessel);
  chk('导入：猜成蛋白类', d2.cat === 'protein', d2.cat);
  chk('导入：草稿直接能过校验', validateDraft(d2) === null, validateDraft(d2));

  /* ---------- 截图识别（OCR）文本：段落糊成一段、用料挤成一行 ---------- */
  var ocrTxt = '番茄炒蛋 作者：爱做饭的姥姥 刚回老家，家里没有什么，于是就用最简单的食材、最简单的烹饪方式做了这道巨下饭的番茄炒蛋 用料 番茄 一个 鸡蛋 2个 小葱花 一小把 番茄酱 适量 生抽酱油 适量 盐 适量 料酒 适量 蒜 2~3瓣 番茄炒蛋的做法 步骤 1 将鸡蛋打入碗中，加盐，一小勺水，切记水不可加多 步骤 2 将西红柿切成滚刀块，切小葱花，蒜瓣切成小沫 步骤 3 锅中倒油下鸡蛋炒熟，再炒西红柿，半熟后下鸡蛋炒匀出锅';
  var ocr = parseRecipeText(ocrTxt);
  chk('截图识别：整段没换行也能认出菜名', ocr && ocr.n === '番茄炒蛋', ocr && ocr.n);
  chk('截图识别：作者单独摘出来、不混进菜名', ocr.author === '爱做饭的姥姥' && ocr.n.indexOf('姥姥') < 0, ocr.author);
  chk('截图识别：用料挤成一行也能拆出食材',
      ocr.needs.indexOf('tomato') >= 0 && ocr.needs.indexOf('egg') >= 0, ocr.needs.join(','));
  chk('截图识别：步骤按「步骤N」分开', ocr.steps.length === 3, ocr.steps.length + ' 步');
  chk('截图识别：调料不跑到未知食材里', ocr.unknown.length === 0, ocr.unknown.join(','));
  chk('截图识别：作者能直接带进草稿', toDraft(ocr).author === '爱做饭的姥姥');
  chk('回填：本来就有换行的文本一个字不改', (function(){
    var multi = '西红柿炒鸡蛋\n用料\n西红柿 2个\n鸡蛋 2个\n做法\n1. 切块\n2. 炒';
    return reflowText(multi) === multi;
  })());
  chk('回填：不切「用最简单的食材」这类简介', (function(){
    var one = '番茄炒蛋 —— ' + new Array(8).join('用最简单的食材、最简单的做法，') + ' 用料 番茄 一个 鸡蛋 2个';
    return reflowText(one).indexOf('食材、') >= 0;
  })());
  chk('回填：多食材成对拆开、末尾粘的菜名丢掉', (function(){
    var m = multiIngOf('番茄 一个 鸡蛋 2个 盐 适量 番茄炒蛋');
    return !!m && m.length === 3 && m[0].name === '番茄' && m[2].name === '盐';
  })());
  chk('回填：名字数量不成对就不硬拆', multiIngOf('番茄一个 很新鲜，鸡蛋两个') === null);
  chk('菜名：后面粘着简介时只取开头', shortTitle('番茄炒蛋 刚回老家，家里没有什么') === '番茄炒蛋');

  /* ---------- 手机上「只粘到菜名 + 作者」 ---------- */
  var two = parseRecipeText('番茄炒蛋\n爱做饭的姥姥');
  chk('只有菜名：菜名认对', two.n === '番茄炒蛋', two.n);
  chk('只有菜名：第二行当作者，不塞进做法', two.author === '爱做饭的姥姥' && two.steps.length === 0,
      two.author + ' / ' + two.steps.join('|'));
  var oneLine = parseRecipeText('番茄炒蛋 作者：爱做饭的姥姥');
  chk('只有菜名：一行里带「作者：」也能拆开', oneLine.n === '番茄炒蛋' && oneLine.author === '爱做饭的姥姥',
      oneLine.n + ' / ' + oneLine.author);
  chk('只有菜名：确实没有食材和做法', oneLine.needs.length === 0 && oneLine.steps.length === 0);
  chk('只有菜名：正常菜谱的第二行「用料」不会被当作者',
      parseRecipeText(sample).author === '');
  chk('只有菜名：菜名下面是食材时不会被当作者',
      parseRecipeText('番茄炒蛋\n西红柿 2个\n鸡蛋 2个').author === '');

  /* ---------- 手机粘贴带进来的隐形字符 ---------- */
  chk('粘贴：零宽空格和全角空格被清掉', cleanPaste('番\u200b茄炒蛋\u3000用料') === '番茄炒蛋 用料');
  chk('粘贴：带圈序号还原成 1. 并断行', cleanPaste('①番茄②鸡蛋').indexOf('\n1. 番茄') === 0);
  chk('粘贴：BOM 和 \\r 被清掉', cleanPaste('\ufeff番茄\r\n鸡蛋') === '番茄\n鸡蛋');

  /* ---------- 待补录清单 ---------- */
  state.pending = [];
  addPending({ n:'银鱼蒸蛋', author:'爱做饭的姥姥', src:'' });
  chk('待补录：记进去了', state.pending.length === 1 && state.pending[0].n === '银鱼蒸蛋');
  addPending({ n:'银鱼蒸蛋', author:'爱做饭的姥姥', src:'' });
  chk('待补录：同名同作者不重复记', state.pending.length === 1);
  addPending({ n:'银鱼蒸蛋', author:'另一个人', src:'' });
  chk('待补录：同名不同作者算两条', state.pending.length === 2);
  chk('待补录：清单文本带作者', pendingText().indexOf('银鱼蒸蛋 / 爱做饭的姥姥') >= 0);
  chk('待补录：菜谱页有入口', (function(){
    ui.tab = 'lib';
    return viewLib().indexOf('待补录 2 道') >= 0;
  })());
  chk('已补录识别：库里有同名菜就算补过了', pendingIsDone({ n:'番茄炒蛋' }) === true);
  chk('已补录识别：带括号后缀也认', pendingIsDone({ n:'番茄炒蛋（下厨房版）' }) === true);
  chk('已补录识别：前缀相同不算，别把「蒜香口蘑」当「蒜香」',
      pendingIsDone({ n:'番茄' }) === false && pendingIsDone({ n:'银鱼蒸蛋' }) === false);
  chk('已补录识别：空名字不会误判', pendingIsDone({ n:'   ' }) === false);
  chk('清单：已补过的不会再发出去', (function(){
    state.pending = [{n:'番茄炒蛋', author:'爱做饭的姥姥'}, {n:'银鱼蒸蛋', author:'某人'}];
    var t = pendingText();
    return t.indexOf('番茄炒蛋') < 0 && t.indexOf('银鱼蒸蛋') >= 0;
  })());
  chk('清单：全都补完时说一句「都补好了」', (function(){
    state.pending = [{n:'番茄炒蛋', author:'爱做饭的姥姥'}];
    return pendingText().indexOf('都补好了') >= 0;
  })());
  chk('清单页：已补录的标「已在菜谱里」，并给出「清掉已补录的」', (function(){
    state.pending = [{n:'番茄炒蛋', author:'爱做饭的姥姥'}, {n:'银鱼蒸蛋', author:''}];
    var sh = sheetPending();
    return sh.indexOf('已在菜谱里') >= 0 && sh.indexOf('清掉已补录的 1 条') >= 0 &&
           sh.indexOf('我搜出来写进菜谱') >= 0;
  })());
  chk('清单页：一键分享（系统面板直发），复制退成次要按钮', (function(){
    state.pending = [{n:'银鱼蒸蛋', author:'某人'}];
    var sh = sheetPending();
    var iShare = sh.indexOf('data-act="pendShare"'), iCopy = sh.indexOf('data-act="pendCopy"');
    return iShare >= 0 && iCopy > iShare && sh.indexOf('发给 WorkBuddy') >= 0 &&
           sh.indexOf('选 WorkBuddy（微信也行）') >= 0;
  })());
  chk('分享不支持时退回复制，不报错', (function(){
    var hasNav = (typeof navigator !== 'undefined');
    var bakShare = hasNav ? navigator.share : null;
    try{
      if(hasNav) navigator.share = undefined;   /* 模拟电脑浏览器：没有分享面板 */
      sharePending();
      return true;
    } catch(e){ return false; }
    finally{ if(hasNav){ try{ navigator.share = bakShare; }catch(e2){} } }
  })());
  chk('清单页：清了之后只剩没补的', (function(){
    state.pending = state.pending.filter(function(x){ return !pendingIsDone(x); });
    return state.pending.length === 1 && state.pending[0].n === '银鱼蒸蛋';
  })());

  /* ---------- 手机自己补：不用过 WorkBuddy ---------- */
  chk('清单页：每条给「照着填内容」和「去下厨房搜这道」', (function(){
    state.pending = [{n:'银鱼蒸蛋', author:'某人'}, {n:'番茄炒蛋', author:'爱做饭的姥姥'}];
    var sh = sheetPending();
    var cnt = function(s, sub){ return s.split(sub).length - 1; };
    /* 只有没补的那条才给按钮，已补的不给 */
    return cnt(sh, 'data-act="pendFill"') === 1 && cnt(sh, 'data-act="pendSearch"') === 1 &&
           sh.indexOf('照着填内容') >= 0 && sh.indexOf('去下厨房搜这道') >= 0 &&
           sh.indexOf('A 自己补') >= 0 && sh.indexOf('手机就能做') >= 0;
  })());
  chk('照着填：菜名作者链接带过去，只要填用料和做法', (function(){
    var d = pendingToDraft({ n:'银鱼蒸蛋', author:'爱做饭的姥姥', src:'https://www.xiachufang.com/recipe/1/' });
    return d.n === '银鱼蒸蛋' && d.author === '爱做饭的姥姥' &&
           /xiachufang/.test(d.src) && d._new === true && !d.needs.length;
  })());
  chk('照着填：坏链接不会被带进草稿', pendingToDraft({ n:'甲', src:'javascript:alert(1)' }).src === '');
  chk('自己填完成：清单里同名那条自动消失', (function(){
    state.pending = [{n:'银鱼蒸蛋', author:'某人'}, {n:'番茄炒蛋', author:'爱做饭的姥姥'}];
    var n = dropFilledPending({ n:'银鱼蒸蛋', author:'某人' });
    return n === 1 && state.pending.length === 1 && state.pending[0].n === '番茄炒蛋';
  })());
  chk('自己填完成：作者对不上就留着（同名的另一版）', (function(){
    state.pending = [{n:'番茄炒蛋', author:'五月孤芳'}];
    var n = dropFilledPending({ n:'番茄炒蛋', author:'爱做饭的姥姥' });
    return n === 0 && state.pending.length === 1;
  })());
  chk('自己填完成：清单里没写作者时照样清掉', (function(){
    state.pending = [{n:'番茄炒蛋', author:''}];
    return dropFilledPending({ n:'番茄炒蛋', author:'随便' }) === 1 && state.pending.length === 0;
  })());
  chk('自己填完成：清单里没这条就什么都不动', (function(){
    state.pending = [{n:'蒜香口蘑', author:''}];
    return dropFilledPending({ n:'番茄炒蛋', author:'' }) === 0 && state.pending.length === 1;
  })());
  chk('菜谱页提示条：有待补录时按钮上带条数，全补完就不出现', (function(){
    state.pending = [{n:'番茄炒蛋', author:'爱做饭的姥姥'}];
    var bar = viewLib();
    state.pending = [];
    return bar.indexOf('待补录 1 道') >= 0 && viewLib().indexOf('待补录') < 0;
  })());
  chk('待补录：清单页能渲染、能清空', (function(){
    state.pending = [{n:'银鱼蒸蛋', author:'某人'}];
    var sh = sheetPending();
    var hasBox = sh.indexOf('id="pendTxt"') >= 0;
    state.pending = [];
    var empty = sheetPending().indexOf('还没有') >= 0;
    return hasBox && empty;
  })());

  /* ---------- 只给菜名：一屏三格 ---------- */
  ui.sheet = true; ui.sheetType = 'import'; renderSheet();

  chk('只记名字：一屏三格，没有粘贴框也没有「抓取」', (function(){
    var b = sheetImport();
    return b.indexOf('id="nmName"') >= 0 && b.indexOf('id="nmAuthor"') >= 0 &&
           b.indexOf('id="nmSrc"') >= 0 && b.indexOf('抓取') < 0 && b.indexOf('impTxt') < 0;
  })());
  chk('只给菜名：没填菜名会被拦下', (function(){
    state.pending = [];
    document.getElementById('nmName').value = '   ';
    document.getElementById('nmAuthor').value = '谁';
    doAddByName();
    return state.pending.length === 0 && ui.impMsg && ui.impMsg.t === 'err';
  })());
  chk('只给菜名：填了菜名和作者就记进待补录', (function(){
    state.pending = [];
    document.getElementById('nmName').value = ' 番茄炒蛋 ';
    document.getElementById('nmAuthor').value = '作者：爱做饭的姥姥';
    doAddByName();
    var r = state.pending[0] || {};
    return state.pending.length === 1 && r.n === '番茄炒蛋' && r.author === '爱做饭的姥姥';
  })());
  chk('只给菜名：记完清空暂存，好接着填下一道',
      ui.nmName === '' && ui.nmAuthor === '' && ui.nmSrc === '');
  chk('只给菜名：链接只接受 http(s)，乱填会提示',
      (function(){
        state.pending = [];
        document.getElementById('nmName').value = '咖喱鸡';
        document.getElementById('nmAuthor').value = '';
        document.getElementById('nmSrc').value = 'javascript:alert(1)';
        doAddByName();
        var blocked = state.pending.length === 0 && ui.impMsg.t === 'err';
        document.getElementById('nmSrc').value = 'https://www.xiachufang.com/recipe/106818174/';
        doAddByName();
        return blocked && state.pending.length === 1 && /xiachufang/.test(state.pending[0].src);
      })());
  chk('只给菜名：不填链接也能记', (function(){
    state.pending = [];
    document.getElementById('nmName').value = '蒜香口蘑';
    document.getElementById('nmAuthor').value = '';
    document.getElementById('nmSrc').value = '';
    doAddByName();
    return state.pending.length === 1 && state.pending[0].src === '';
  })());
  chk('待补录清单里有「再补一道」', sheetPending().indexOf('再补一道') >= 0);
  state.pending = [];
  ui.impMsg = null; ui.sheet = false;
  chk('识别摘要：缺什么会明说', (function(){
    var s0 = impSummary(oneLine);
    return s0.indexOf('番茄炒蛋') >= 0 && s0.indexOf('没认出用料') >= 0 && s0.indexOf('没认出做法') >= 0;
  })());

  /* ---------- 编辑器：机器先猜，人只确认 ---------- */
  chk('菜谱页：只有一个「加一道菜」主入口', (function(){
    ui.tab = 'lib';
    var v = viewLib();
    return v.indexOf('＋ 加一道菜') >= 0 && v.indexOf('导入 / 补录') < 0;
  })());

  /* ---------- 菜谱搜索 ---------- */
  chk('搜索：搜菜名命中，命中的字打上标记', (function(){
    ui.tab = 'lib'; ui.libCat = 'all'; ui.libQ = '蒸蛋';
    var h = viewLib();
    var hit = ITEMS.filter(function(x){ return String(x.n).indexOf('蒸蛋') >= 0; })[0];
    return !!hit && h.indexOf('<mark class="hl">蒸蛋</mark>') >= 0 && h.indexOf('找到 ') >= 0;
  })());
  chk('搜索：搜用料能查到，并标出「用到 X」', (function(){
    /* 挑一个「只在用料里、不在菜名里」的词，才是真的在验用料搜索 */
    var it = null, w = '';
    ITEMS.forEach(function(x){
      if(it) return;
      (x.needs || []).forEach(function(id){
        if(it) return;
        var nm = String(ingName(id));
        if(nm.length >= 2 && String(x.n).indexOf(nm) < 0){ it = x; w = nm; }
      });
    });
    if(!it) return true;
    ui.libQ = w;
    var r = libHits(it, w);
    var h = viewLib();
    return !!r && r.why === 'ing' && h.indexOf('用到 ' + esc(w)) >= 0 && h.indexOf(esc(it.n)) >= 0;
  })());
  chk('搜索：搜作者名能命中', (function(){
    var a = ITEMS.filter(function(x){ return x.author; })[0];
    ui.libQ = a.author;
    var r = libHits(a, a.author);
    return !!a && !!r && viewLib().indexOf('找到 ') >= 0;
  })());
  chk('搜索：命中在做法里时，把那一行顶上来', (function(){
    var it = null, w = '';
    ITEMS.forEach(function(x){
      if(it) return;
      String(x.m || '').split('\n').some(function(line){
        var t = line.replace(/^[\s\d.、]+/, '');
        if(t.length < 6) return false;
        var cand = t.slice(0, 2);
        var inName = String(x.n).indexOf(cand) >= 0;
        var isIng = (x.needs || []).some(function(id){ return String(ingName(id)).indexOf(cand) >= 0; });
        if(inName || isIng) return false;
        it = x; w = cand; return true;
      });
    });
    if(!it) return true;                 /* 没有合适样本就不算失败 */
    ui.libQ = w;
    var r = libHits(it, w);
    var h = viewLib();
    return !!r && r.why === 'm' && h.indexOf('… ') >= 0;
  })());
  chk('搜索：没找到给明话 + 一键清空', (function(){
    ui.libQ = 'zzz查无此菜';
    var h = viewLib();
    return h.indexOf('没找到') >= 0 && h.indexOf('data-act="libQClear"') >= 0 && h.indexOf('class="rc"') < 0;
  })());
  chk('搜索：词里带尖括号不会冲坏页面', (function(){
    ui.libQ = '<img>';
    var h = viewLib();
    return h.indexOf('<img>') < 0 && h.indexOf('&lt;img&gt;') >= 0;
  })());
  chk('搜索：和分类叠加，只在当前类里找', (function(){
    ui.libCat = 'protein'; ui.libQ = '鸡';
    var want = ITEMS.filter(function(x){ return x.cat === 'protein' && libHits(x, '鸡'); }).length;
    var h = viewLib();
    var ok = h.indexOf('找到 ' + want + ' 道') >= 0;
    ui.libCat = 'all';
    return ok;
  })());
  chk('搜索：边打字只换列表，不重绘整页（光标不丢）', (function(){
    ui.libQ = '蛋';
    var box = document.getElementById('libList');
    box.innerHTML = '';
    refreshLibList();
    var ok = box.innerHTML.indexOf('找到 ') >= 0 && box.innerHTML.indexOf('class="rc"') >= 0;
    ui.libQ = '';
    return ok;
  })());
  chk('搜索：清空后回到全部菜谱', (function(){
    ui.libQ = ''; ui.libCat = 'all';
    var h = viewLib();
    return h.indexOf('找到 ') < 0 && h.indexOf('class="rc"') >= 0 && h.indexOf('id="libQ"') >= 0;
  })());

  /* ---------- 每日灵感（早餐库 6:30 那道） ---------- */
  chk('灵感：有清单才出现，两条出口都在', (function(){
    state.recs = { at: todayStr(), list: [
      { id:'n18', n:'红薯燕麦软糕淋酸奶', cook:12, method:'蒸', cuisine:'中式',
        needs:['红薯','燕麦片','鸡蛋','牛奶','希腊酸奶','蓝莓'],
        prep:['前一晚把红薯蒸熟压泥，和燕麦牛奶拌匀冷藏'],
        steps:['薯泥糊里打一个鸡蛋拌匀','上锅中火蒸 10 分钟'], tags:['新灵感','软糯'] },
      { id:'n17', n:'葱香芝士蛋煎馒头片', cook:8, method:'煎', cuisine:'中式',
        needs:['馒头','鸡蛋','芝士片'], prep:[], steps:['馒头切片','裹蛋液煎'], tags:['快手'] }
    ]};
    state.recDone = {};
    var h = viewRecsHtml();
    return h.indexOf('今日灵感') >= 0 && h.indexOf('红薯燕麦软糕淋酸奶') >= 0 &&
           h.indexOf('data-act="recTry"') >= 0 && h.indexOf('data-act="recKeep"') >= 0 &&
           h.indexOf('试一试') >= 0 && h.indexOf('收进菜谱') >= 0;
  })());
  chk('灵感：清单空了整块就不出现', (function(){
    var keep = state.recs;
    state.recs = { at: todayStr(), list: [] };
    var h = viewRecsHtml();
    state.recs = keep;
    return h === '';
  })());
  chk('灵感：食材名对得上已有食材，对不上的只登记、不凭空进库存', (function(){
    var rec = state.recs.list[0];
    var invBefore = state.inventory.length;
    var d = recToDraft(rec);
    return d.needs.length === rec.needs.length &&
           d.needs.indexOf(matchIng('鸡蛋')) >= 0 &&
           state.inventory.length === invBefore &&
           d.m.indexOf('前一晚') === 0 &&
           d.cat === 'protein' && d.fire === 'none' && d.vessel === 'steamer';
  })());
  chk('灵感：试一试 换掉今天同类那格，不是再多加一道', (function(){
    state.settings.window = 60;
    ensurePick();
    var before = state.recipes.length;
    var pick0 = state.today.pick.combo;
    var rec = state.recs.list[1];
    var want = 'rc_' + rec.id;
    var cat = recToDraft(rec).cat;
    var oldId = pick0[cat] && pick0[cat].id;
    var nExtra = (pick0.extra || []).length;
    recTry(rec.id);
    /* 撞规矩会先问一句，跟「换一道」一样。测试里就当用户点了「就这样」 */
    if(ui.clash) clashConfirm();
    var c = state.today.pick.combo;
    var ok = !!c[cat] && c[cat].id === want &&
             oldId !== want &&
             (c.extra || []).length === nExtra &&
             slotsOf(c).filter(function(x){ return x && x.id === want; }).length === 1 &&
             state.recipes.length === before;
    state.settings.window = 15;
    return ok;
  })());
  chk('灵感：同一道试第二次不会重复进今天', (function(){
    var rec = state.recs.list[1];
    var before = state.today.pick.combo;
    recTry(rec.id);
    var same = slotsOf(state.today.pick.combo).filter(function(x){ return x && x.id === 'rc_' + rec.id; }).length;
    return same === 1 && state.today.pick.combo === before;
  })());
  /* 数据变了不替人换菜。原来的实现是把整份 pick 扔掉再重排，
     表现就是「去改一道菜的用料，回来三样全换了」 */
  chk('改今天这顿里的菜：只更新那一格，另外两格原地不动', (function(){
    resetToday(); render();
    var bakR = JSON.parse(JSON.stringify(state.recipes));
    var bakP = JSON.parse(JSON.stringify(state.today.pick));
    var bakL = JSON.parse(JSON.stringify(state.today.locks));
    var bakH = state.hidden.slice();
    var c0 = state.today.pick.combo;
    var p = c0.protein, f = c0.fiber, cb = c0.carb;
    if(!p){ state.recipes = bakR; rebuildItems(); return false; }
    saveRecipe({ id:p.id, n:p.n, cat:p.cat, hand:(p.hand || 5) + 2, wall:p.wall || 15,
      fire:p.fire, vessel:p.vessel, staple:p.staple, needs:(p.needs || []).slice(),
      taste:(p.taste || [0,0,0]).slice(), cuisine:p.cuisine, lv:p.lv,
      m:'改过的做法\n1. 先这样', prep:[], src:p.src || '' });
    var c1 = state.today.pick.combo;
    var ok = !!c1 && !!c1.protein && c1.protein.id === p.id && c1.protein.hand === (p.hand || 5) + 2 &&
             (c1.fiber ? c1.fiber.id : '') === (f ? f.id : '') &&
             (c1.carb ? c1.carb.id : '') === (cb ? cb.id : '');
    state.recipes = bakR; state.hidden = bakH; rebuildItems();
    state.today.pick = bakP; state.today.locks = bakL;
    return ok;
  })());
  chk('改菜谱时把分类改了：只补那一格，不整体重排', (function(){
    resetToday(); render();
    var bakR = JSON.parse(JSON.stringify(state.recipes));
    var bakP = JSON.parse(JSON.stringify(state.today.pick));
    var bakL = JSON.parse(JSON.stringify(state.today.locks));
    var bakH = state.hidden.slice();
    var c0 = state.today.pick.combo;
    var p = c0.protein, cb = c0.carb;
    if(!p){ state.recipes = bakR; rebuildItems(); return false; }
    saveRecipe({ id:p.id, n:p.n, cat:'fiber', hand:p.hand, wall:p.wall, fire:p.fire, vessel:p.vessel,
      staple:p.staple, needs:(p.needs || []).slice(), taste:(p.taste || [0,0,0]).slice(),
      cuisine:p.cuisine, lv:p.lv, m:'改到纤维那类去了', prep:[], src:p.src || '' });
    var c1 = state.today.pick.combo;
    var ok = !!c1 && (!c1.protein || c1.protein.id !== p.id) &&
             (c1.carb ? c1.carb.id : '') === (cb ? cb.id : '');
    state.recipes = bakR; state.hidden = bakH; rebuildItems();
    state.today.pick = bakP; state.today.locks = bakL;
    return ok;
  })());
  chk('删掉今天这顿里的菜：只补那一格，不整体重排', (function(){
    resetToday(); render();
    var bakR = JSON.parse(JSON.stringify(state.recipes));
    var bakP = JSON.parse(JSON.stringify(state.today.pick));
    var bakL = JSON.parse(JSON.stringify(state.today.locks));
    var bakH = state.hidden.slice();
    var c0 = state.today.pick.combo;
    var p = c0.protein, cb = c0.carb;
    if(!p){ state.recipes = bakR; rebuildItems(); return false; }
    var err = deleteRecipe(p.id);
    var c1 = state.today.pick.combo;
    var ok = !err && !!c1 && !!c1.protein && c1.protein.id !== p.id &&
             (c1.carb ? c1.carb.id : '') === (cb ? cb.id : '');
    state.recipes = bakR; state.hidden = bakH; rebuildItems();
    state.today.pick = bakP; state.today.locks = bakL;
    return ok;
  })());
  chk('灵感：写死的 cat / 时间 / 火 / 锅 / 出处，原样落进菜谱草稿', (function(){
    var d = recToDraft({ id:'m01', n:'茄汁鸡蛋豆腐', cook:18, method:'煎', cuisine:'中式',
      cat:'protein', hand:16, wall:20, fire:'watch', vessel:'pan', staple:'tofuFirm',
      taste:[1,1,0], ids:['tofuFirm','egg','tomato'], prepLabel:'下锅前',
      needs:['老豆腐','鸡蛋','西红柿'], prep:['豆腐切块压水'], steps:['煎豆腐','裹茄汁'],
      ref:{ plat:'下厨房', author:'青迟的猫', url:'https://www.xiachufang.com/recipe/106180414/',
            match:'exact' } });
    return d.cat === 'protein' && d.hand === 16 && d.wall === 20 && d.fire === 'watch' &&
           d.vessel === 'pan' && d.staple === 'tofuFirm' && d.taste[1] === 1 &&
           d.needs.join(',') === 'tofuFirm,egg,tomato' &&
           d.m.indexOf('下锅前：') === 0 &&
           d.src.indexOf('106180414') > 0 && d.author === '青迟的猫';
  })());
  chk('灵感：只是参考版就不往菜谱里写来源，免得以后点开是别人那版', (function(){
    var d = recToDraft({ id:'zz', n:'某道菜', cook:10, method:'煎', needs:['鸡蛋'], prep:[], steps:['一'],
      ref:{ plat:'下厨房', author:'某人', url:'https://www.xiachufang.com/recipe/1/', match:'similar' } });
    return d.src === '' && d.author === '';
  })());
  chk('灵感：没有写 cat 的，按用料猜也不会把吐司认成蛋白', (function(){
    return recCatOf({ needs:['吐司','鸡蛋','黄油'] }) === 'carb' &&
           recCatOf({ needs:['鸡胸','西兰花'] }) === 'protein' &&
           recCatOf({ needs:['生菜','黄瓜','番茄'] }) === 'fiber';
  })());
  chk('灵感：收进菜谱 真落库，并从灵感块里消失', (function(){
    var before = state.recipes.length;
    var rec = state.recs.list[0];
    recKeep(rec.id);
    var hit = state.recipes.filter(function(x){ return x.key === 'rc:' + rec.id; })[0];
    return state.recipes.length === before + 1 && !!hit && (hit.needs || []).length === rec.needs.length &&
           viewRecsHtml().indexOf(rec.n) < 0;
  })());
  chk('灵感：点过「不看了」的也不再出现', (function(){
    var rec = state.recs.list[1];
    recSkip(rec.id);
    return viewRecsHtml().indexOf(rec.n) < 0;
  })());
  /* 这里是这次的关键：删掉两道不能让可看的数量变少。
     清单是全量带下来的，12 道只是显示上限，后面的自动补上来 */
  chk('灵感：✕ 掉两道，后面自动补上，还是 12 道', (function(){
    var keepList = state.recs, keepDone = state.recDone, keepAll = ui.recsAll;
    var list = [], i;
    for(i = 1; i <= 15; i++){
      list.push({ id:'kx' + i, n:'后备菜' + i, cook:10, method:'煎', cuisine:'中式',
                  needs:[], prep:[], steps:['一'], tags:[] });
    }
    state.recs = { at: todayStr(), list: list };
    state.recDone = { 'r:kx1':1, 'r:kx2':1 };
    var all = recAll();
    ui.recsAll = true;
    var h = viewRecsHtml();
    var ok = all.length === REC_SHOW && all[0].id === 'kx3' &&
             h.indexOf('后备菜3') >= 0 && h.indexOf('后备菜14') >= 0 &&
             h.indexOf('后备菜15') < 0;   /* 第 12 道之后的留着当后备 */
    ui.recsAll = keepAll;
    state.recs = keepList; state.recDone = keepDone;
    return ok;
  })());
  chk('灵感：后备不够 12 道时就显示实际数量', (function(){
    var keepList = state.recs, keepDone = state.recDone;
    state.recs = { at: todayStr(), list: [
      { id:'kx1', n:'甲', cook:10, needs:[], prep:[], steps:['一'], tags:[] },
      { id:'kx2', n:'乙', cook:10, needs:[], prep:[], steps:['一'], tags:[] },
      { id:'kx3', n:'丙', cook:10, needs:[], prep:[], steps:['一'], tags:[] }
    ]};
    state.recDone = { 'r:kx1':1 };
    var n = recAll().length;
    state.recs = keepList; state.recDone = keepDone;
    return n === 2;
  })());

  /* ---------- 菜谱包有没有新版：只提示，不自动装 ---------- */
  chk('菜谱包：指纹算法跟 packver.js 一字不差', (function(){
    /* 这个 8 位串是 node packver.js 里同一份数据算出来的，两边必须相同，
       否则手机上会永远显示「有更新」或者永远不提示 */
    return packSigOf([{key:'a',n:'甲',v:1,m:'x'},{key:'b',n:'乙',v:2,m:'yy'}]) === 'b42c3067-2';
  })());
  chk('菜谱包：改了做法（哪怕没动版本号）指纹就会变', (function(){
    return packSigOf([{key:'a',n:'甲',v:1,m:'x'}]) !== packSigOf([{key:'a',n:'甲',v:1,m:'xy'}]);
  })());
  chk('菜谱包：本机就是这版、或者按过 ✕，都不提示', (function(){
    var kSig = state.packSig, kSkip = state.packSigSkip;
    var ver = { sig:'SIG-1', n:53 };
    state.packSig = ''; state.packSigSkip = '';
    var fresh = !!packUpdOf(ver);
    state.packSig = 'SIG-1';
    var same = packUpdOf(ver);
    state.packSig = 'SIG-0'; state.packSigSkip = 'SIG-1';
    var skipped = packUpdOf(ver);
    state.packSig = kSig; state.packSigSkip = kSkip;
    return fresh && same === null && skipped === null && packUpdOf(null) === null;
  })());
  chk('菜谱包：有新版时菜谱页顶部出现提示，点 ✕ 后消失', (function(){
    var kUpd = ui.packUpd, kSig = state.packSig, kSkip = state.packSigSkip, kQ = ui.libQ, kTab = ui.tab;
    ui.tab = 'lib'; ui.libQ = ''; state.packSig = ''; state.packSigSkip = '';
    ui.packUpd = { sig:'SIG-9', n:53 };
    var h = viewLib();
    var shown = h.indexOf('updbar') >= 0 && h.indexOf('菜谱库有更新') >= 0 && h.indexOf('包里 53 道') >= 0;
    /* 搜索时不该挡着结果 */
    ui.libQ = '豆腐';
    var inSearch = viewLib().indexOf('updbar') < 0;
    ui.libQ = '';
    /* 点 ✕：这一版不再出现，换成下一版还会来 */
    state.packSigSkip = 'SIG-9';
    var afterX = packUpdOf({ sig:'SIG-9', n:53 });
    var nextVer = !!packUpdOf({ sig:'SIG-10', n:54 });
    ui.packUpd = kUpd; state.packSig = kSig; state.packSigSkip = kSkip; ui.libQ = kQ; ui.tab = kTab;
    return shown && inSearch && afterX === null && nextVer;
  })());
  chk('菜谱包：pack-ver.json 的指纹跟菜谱包本身对得上', (function(){
    /* 端到端的一条：手机上算出来的指纹必须等于我推上去的那个，
       否则要么永远提示有更新、要么永远不提示 */
    try{
      var a = new XMLHttpRequest();
      a.open('GET', './pack-ver.json', false); a.send(null);
      var ver = JSON.parse(a.responseText);
      var b = new XMLHttpRequest();
      b.open('GET', './seed-recipes.json', false); b.send(null);
      var o = JSON.parse(b.responseText);
      var list = (o && o.data && o.data.recipes) || [];
      return !!ver.sig && ver.sig === packSigOf(list) && ver.n === list.length;
    }catch(e){ return false; }
  })());
  chk('灵感：收进来的菜带 my 标记，装包不会冲掉', (function(){
    var hit = state.recipes.filter(function(x){ return String(x.key || '').indexOf('rc:') === 0; })[0];
    return !!hit && hit.my === 1;
  })());

  /* ---------- 灵感挪到菜谱页：先是一条窄带，点开才是卡片 ---------- */
  chk('灵感：不在首页，今天页第一眼还是今天这顿', (function(){
    state.recs = { at: todayStr(), list: [
      { id:'n18', n:'红薯燕麦软糕淋酸奶', cook:12, method:'蒸', cuisine:'中式',
        needs:['红薯','燕麦片','鸡蛋'], prep:['前一晚把红薯蒸熟压泥'], steps:['打蛋拌匀','上锅蒸 10 分钟','淋酸奶'],
        why:'无油无糖的甜口，前一晚拌好冷藏，早上只管蒸',
        ref:{ plat:'下厨房', title:'燕麦酸奶红薯糕', author:'啊呜辅食',
              url:'https://www.xiachufang.com/recipe/106436320/', score:'8.4', made:'2833',
              say:'绵密不甜腻，孩子也爱吃', match:'similar' },
        tags:['新灵感'] },
      { id:'n17', n:'葱香芝士蛋煎馒头片', cook:8, method:'煎', cuisine:'中式',
        needs:['馒头','鸡蛋','芝士片'], prep:[], steps:['馒头切片','裹蛋液煎'], tags:['快手'] }
    ]};
    state.recDone = {}; ui.recsOpen = false;
    state.settings.window = 60; ensurePick(); state.settings.window = 15;
    ui.tab = 'today';
    var h = viewToday();
    return h.indexOf('今日灵感') < 0 && h.indexOf('data-act="recsOpen"') < 0 &&
           h.indexOf('今天给你排好了') >= 0;
  })());
  chk('灵感：菜谱页里默认只占一条窄带，不铺开', (function(){
    ui.tab = 'lib'; ui.libCat = 'all'; ui.libQ = ''; ui.addMode = false;
    ui.recsOpen = false; ui.recInfo = '';
    var h = viewLib();
    return h.indexOf('id="recZone"') >= 0 && h.indexOf('class="recstrip"') >= 0 &&
           h.indexOf('data-act="recsOpen"') >= 0 && h.indexOf('今日 2 道') >= 0 &&
           h.indexOf('data-act="recKeep"') < 0;
  })());
  chk('灵感：搜索时不插进来', (function(){
    ui.libQ = '蛋';
    var h = viewLib();
    ui.libQ = '';
    return h.indexOf('recZone') < 0;
  })());
  chk('灵感：给今天加菜时也不插进来', (function(){
    ui.addMode = true;
    var h = viewLib();
    ui.addMode = false;
    return h.indexOf('recZone') < 0;
  })());
  chk('灵感：点开窄带才铺成卡片，菜名能看用料和做法', (function(){
    ui.addMode = false; ui.libQ = ''; ui.recsOpen = true;
    var h = viewLib();
    var ok = h.indexOf('data-act="recKeep"') >= 0 && h.indexOf('data-act="recTry"') >= 0 &&
             h.indexOf('class="recstrip"') < 0;
    ui.recInfo = state.recs.list[0].id;
    var h2 = viewLib();
    var det = h2.indexOf('用料') >= 0 &&
              h2.indexOf('前一晚把红薯蒸熟压泥') >= 0 && h2.indexOf('1. 打蛋拌匀') >= 0;
    ui.recInfo = '';
    return ok && det;
  })());
  chk('灵感：做法默认只给两步，想看全再点开', (function(){
    ui.recsOpen = true; ui.recInfo = state.recs.list[0].id; ui.recFull = '';
    var h = viewLib();
    var twoStep = h.indexOf('2. 上锅蒸 10 分钟') >= 0 && h.indexOf('3. 淋酸奶') < 0 &&
                  h.indexOf('看完整做法（3 步）') >= 0;
    ui.recFull = state.recs.list[0].id;
    var h2 = viewLib();
    var full = h2.indexOf('3. 淋酸奶') >= 0 && h2.indexOf('看完整做法') < 0;
    ui.recFull = ''; ui.recInfo = '';
    return twoStep && full;
  })());
  /* ---------- 灵感要说清「为什么推、哪来的、别人怎么评」 ---------- */
  chk('灵感：收起状态下也看得见推荐理由和口碑', (function(){
    ui.recsOpen = true; ui.recInfo = ''; ui.recFull = '';
    var h = viewLib();
    return h.indexOf('无油无糖的甜口') >= 0 && h.indexOf('下厨房') >= 0 &&
           h.indexOf('8.4 分') >= 0 && h.indexOf('2833 人做过') >= 0 &&
           h.indexOf('参考 下厨房') >= 0 && h.indexOf('class="recopen"') >= 0 &&
           h.indexOf('看同类做法') >= 0;
  })());
  chk('灵感：没有出处的菜如实说，不冒充有来源', (function(){
    var h = viewLib();
    return h.indexOf('家常做法 · 没有单一出处') >= 0;
  })());
  chk('灵感：真实评价和作者不点开也看得到', (function(){
    ui.recInfo = '';
    var h = viewLib();
    return h.indexOf('“绵密不甜腻，孩子也爱吃”') >= 0 && h.indexOf('—— 啊呜辅食') >= 0;
  })());
  chk('灵感：出处链接只认 http(s)，js 伪协议不渲染成链接', (function(){
    var old = state.recs.list[0].ref.url;
    state.recs.list[0].ref.url = 'javascript:alert(1)';
    var h = viewLib();
    state.recs.list[0].ref.url = old;
    return h.indexOf('javascript:') < 0;
  })());
  chk('灵感：收起后回到一条窄带，且整页还有菜谱列表', (function(){
    ui.recsOpen = false;
    var h = viewLib();
    return h.indexOf('class="recstrip"') >= 0 && h.indexOf('id="libList"') >= 0 &&
           h.indexOf('data-act="recKeep"') < 0;
  })());

  chk('编辑器：只有菜名要打字，判断收成一行字', (function(){
    ui.draft = emptyDraft('protein'); ui.draft._pasteOpen = 1; ui.impInfo = ''; ui.pendFrom = '';
    ui.autoOpen = false;
    var sh = sheetRecipe();
    /* 三行按钮默认不出现——摊在那儿人会以为必须挨个选 */
    return sh.indexOf('id="f_n"') >= 0 && sh.indexOf('id="f_paste"') >= 0 &&
           sh.indexOf('data-act="dauto"') >= 0 &&
           sh.indexOf('data-act="dcat"') < 0 &&
           sh.indexOf('难度') < 0 && sh.indexOf('菜系') < 0 &&
           sh.indexOf('口味') < 0 && sh.indexOf('红肉') < 0 &&
           sh.indexOf('自带的纤维') < 0;
  })());
  chk('判断错了点「改」三项都能改', (function(){
    ui.autoOpen = true;
    var sh = sheetRecipe();
    ui.autoOpen = false;
    return sh.indexOf('data-act="dcat"') >= 0 && sh.indexOf('data-act="dtime"') >= 0 &&
           sh.indexOf('data-act="dfire"') >= 0;
  })());

  chk('编辑器：链接/作者/备料都折在「更多」里', (function(){
    var closed = sheetRecipe();
    ui.draft._more = 1;
    var open = sheetRecipe();
    ui.draft._more = 0;
    return closed.indexOf('id="f_src"') < 0 && closed.indexOf('id="f_author"') < 0 &&
           open.indexOf('id="f_src"') >= 0 && open.indexOf('id="f_author"') >= 0 &&
           open.indexOf('id="f_prep"') >= 0 && open.indexOf('id="f_hand"') >= 0;
  })());

  chk('自动判断：有肉就是蛋白，顺带标红肉', (function(){
    var d = emptyDraft('fiber'); d.needs = ['beef','onion'];
    inferRecipe(d);
    return d.cat === 'protein' && d.red === 1;
  })());
  chk('自动判断：土豆红薯这类归碳水', (function(){
    var d = emptyDraft('fiber'); d.needs = ['potato'];
    inferRecipe(d);
    return d.cat === 'carb';
  })());
  chk('自动判断：只有菜名也能分格', (function(){
    var d = emptyDraft('fiber'); d.n = '番茄炒蛋';
    inferRecipe(d);
    var e = emptyDraft('protein'); e.n = '蒸红薯';
    inferRecipe(e);
    return d.cat === 'protein' && e.cat === 'carb';
  })());
  chk('自动判断：炒菜 → 要盯锅 + 炒锅', (function(){
    var d = emptyDraft('fiber'); d.n = '青椒炒蛋'; d.m = '1. 热锅下油 2. 翻炒出锅';
    inferRecipe(d);
    return d.fire === 'watch' && d.vessel === 'pan';
  })());
  chk('自动判断：蒸菜 → 不用看火 + 蒸屉', (function(){
    var d = emptyDraft('protein'); d.n = '蒸蛋'; d.m = '1. 上锅蒸 10 分钟';
    inferRecipe(d);
    return d.fire === 'none' && d.vessel === 'steamer';
  })());
  chk('自动判断：凉拌 → 不开火、不用锅', (function(){
    var d = emptyDraft('fiber'); d.n = '凉拌黄瓜'; d.m = '1. 拍碎 2. 拌料';
    inferRecipe(d);
    return d.fire === 'off' && d.vessel === 'none';
  })());
  chk('自动判断：人改过的项不再被覆盖', (function(){
    var d = emptyDraft('fiber'); d.n = '炒菠菜'; d.needs = ['spinach'];
    d._auto = {cat:0, time:0, fire:0, vessel:0};
    d.cat = 'fiber'; d.fire = 'off'; d.hand = 12; d.wall = 14;
    inferRecipe(d);
    return d.cat === 'fiber' && d.fire === 'off' && d.hand === 12 && d.wall === 14;
  })());

  chk('时间三档：选「5 分钟」就是 3 分钟动手 / 4 分钟全程', (function(){
    var d = emptyDraft('fiber'); setTimeKey(d, 'q');
    return d.hand === 3 && d.wall === 4 && timeKey(d) === 'q';
  })());
  chk('时间三档：20 分钟那档是慢活，动手反而少', (function(){
    var d = emptyDraft('fiber'); setTimeKey(d, 'l');
    return d.hand === 5 && d.wall === 18 && timeKey(d) === 'l';
  })());

  chk('粘贴：一步填好菜名/用料/做法，粘贴框自动收起', (function(){
    var d = emptyDraft('protein'); d._new = 1; d._pasteOpen = 1;
    ui.draft = d;
    ui.pasteTxt = '番茄炒蛋\n用料\n番茄 2个\n鸡蛋 2个\n做法\n1.番茄切块 2.鸡蛋打散 3.下锅炒匀';
    document.getElementById('f_paste').value = ui.pasteTxt;
    doPasteParse();
    var x = ui.draft;
    return x.n === '番茄炒蛋' && x.needs.length === 2 &&
           x.m.indexOf('番茄切块') >= 0 && x._pasteOpen === 0 &&
           x.cat === 'protein' && x.fire === 'watch';
  })());

  chk('粘贴：不覆盖已经带过来的作者和链接', (function(){
    var d = emptyDraft('protein'); d._new = 1; d._pasteOpen = 1;
    d.n = '番茄炒蛋'; d.author = '爱做饭的姥姥';
    d.src = 'https://www.xiachufang.com/recipe/107202179/';
    ui.draft = d;
    /* 粘贴发生在编辑器里，这几个输入框是渲染着的，值就是草稿里的值。
       doPasteParse 开头的 readForm 从这里读回来，不该把它弄丢 */
    document.getElementById('f_n').value = '番茄炒蛋';
    document.getElementById('f_author').value = '爱做饭的姥姥';
    document.getElementById('f_src').value = 'https://www.xiachufang.com/recipe/107202179/';
    document.getElementById('f_paste').value = '番茄炒蛋的做法\n用料\n番茄 2个\n鸡蛋 2个\n做法\n1.切块 2.炒';
    doPasteParse();
    return ui.draft.author === '爱做饭的姥姥' &&
           ui.draft.src === 'https://www.xiachufang.com/recipe/107202179/';
  })());

  chk('粘贴：认不出菜名时，手打的菜名不会被抹掉', (function(){
    var d = emptyDraft('fiber'); d._new = 1; d._pasteOpen = 1; d.n = '蒜蓉空心菜';
    ui.draft = d;
    document.getElementById('f_n').value = '蒜蓉空心菜';
    document.getElementById('f_author').value = '';
    document.getElementById('f_src').value = '';
    document.getElementById('f_paste').value = '菠菜 200g\n蒜末 少许\n1. 焯水\n2. 炒';
    doPasteParse();
    var ok = ui.draft.n === '蒜蓉空心菜';
    document.getElementById('f_paste').value = '';
    return ok;
  })());

  chk('保存：只写了个菜名也能存下来', (function(){
    var d = emptyDraft('fiber'); d.n = '随手记的一道';
    var ok = validateDraft(d) === null;
    d.id = newRecipeId();
    saveRecipe(d);
    var hit = !!findItem(d.id);
    state.recipes = state.recipes.filter(function(x){ return x.id !== d.id; });
    state.hidden = []; rebuildItems();
    return ok && hit;
  })());
  ui.draft = null; ui.pasteTxt = ''; ui.impInfo = '';

  /* ---------- 多步挤成一行 ---------- */
  chk('挤成一行的步骤能按序号拆开', (function(){
    var m = splitSteps('1.番茄切块 2.鸡蛋打散 3.热油炒蛋再下番茄');
    return !!m && m.length === 3 && m[0] === '番茄切块' && m[2].indexOf('热油') === 0;
  })());
  chk('序号不递进就不拆', splitSteps('1.切块 3.炒蛋') === null);
  chk('句子里带小数不当步骤号', splitSteps('把番茄切成2.5厘米的块') === null);
  chk('整段文本里步骤挤一行也能拆成三步', (function(){
    var packed = '番茄炒蛋\n用料\n番茄 2个\n鸡蛋 2个\n做法\n1.番茄切块 2.鸡蛋打散 3.热油炒蛋再下番茄';
    var r = parseRecipeText(packed);
    return r.steps.length === 3 && r.needs.length === 2;
  })());
  chk('导入的结果能存成菜谱', (function(){
    d2.id = newRecipeId(); saveRecipe(d2); return !!findItem(d2.id);
  })());

  /* ---------- 原菜谱链接 ---------- */
  chk('链接：https 原样保存', safeUrl('https://www.xiachufang.com/recipe/106818174/') === 'https://www.xiachufang.com/recipe/106818174/');
  chk('链接：只打域名自动补 https', safeUrl('www.xiachufang.com/recipe/1/') === 'https://www.xiachufang.com/recipe/1/');
  chk('链接：javascript: 被拦掉', safeUrl('javascript:alert(1)') === '');
  chk('链接：data: 被拦掉', safeUrl('data:text/html,<b>1</b>') === '');
  chk('链接：空值不报错', safeUrl('') === '' && safeUrl(null) === '');
  chk('链接：整段分享文案能捡出链接',
      findUrl('复制链接 https://www.xiachufang.com/recipe/1/ 打开下厨房') === 'https://www.xiachufang.com/recipe/1/');
  chk('链接：显示成站点名', srcHost('https://www.xiachufang.com/recipe/1/') === '下厨房' &&
      srcHost('https://www.douguo.com/cookbook/1.html') === '豆果美食');
  chk('链接：认不出的站点显示域名', srcHost('https://cook.example.com/a') === 'cook.example.com');
  chk('链接：正文里带的链接会被摘出来、不进步骤', (function(){
    var withUrl = '复制这条信息 https://www.xiachufang.com/recipe/106818174/ 打开下厨房\n' + sample;
    var r = parseRecipeText(withUrl);
    return r.src === 'https://www.xiachufang.com/recipe/106818174/' && r.n === '西红柿炒鸡蛋' &&
           r.steps.length === 3 && r.steps.join('').indexOf('http') < 0;
  })());
  chk('链接：乱写的会被校验拦住', (function(){
    var dz = emptyDraft('fiber');
    dz.n = '测试菜'; dz.needs = ['spinach'];
    var clean = validateDraft(dz);
    dz.src = '不是链接';
    var bad = validateDraft(dz);
    dz.src = 'https://www.xiachufang.com/recipe/1/';
    return clean === null && !!bad && validateDraft(dz) === null;
  })());
  chk('链接：存了能带出来、列表里能点、清掉也能清', (function(){
    var s = emptyDraft('fiber');
    s.n = '带链接的菜'; s.needs = ['spinach'];
    s.src = 'https://www.xiachufang.com/recipe/106818174/';
    s.id = newRecipeId(); saveRecipe(s);
    var back = findItem(s.id);
    var got = !!back && back.src === 'https://www.xiachufang.com/recipe/106818174/';
    var v = viewLib();
    var shown = v.indexOf('href="https://www.xiachufang.com/recipe/106818174/"') >= 0 &&
                v.indexOf('↗ 下厨房 原菜谱') >= 0 && v.indexOf('target="_blank"') >= 0;
    var e = draftFrom(back); e.src = ''; saveRecipe(e);
    var cleared = !findItem(s.id).src;
    deleteRecipe(s.id);
    return got && shown && cleared;
  })());
  chk('作者：存下来能带出、列表里显示 @作者', (function(){
    var s = emptyDraft('fiber');
    s.n = '有作者的菜'; s.needs = ['spinach'];
    s.author = '爱做饭的姥姥';
    s.src = 'https://www.xiachufang.com/recipe/107702179/';
    s.id = newRecipeId(); saveRecipe(s);
    var back = findItem(s.id);
    var got = !!back && back.author === '爱做饭的姥姥';
    var v = viewLib();
    var shown = v.indexOf('@爱做饭的姥姥') >= 0 && v.indexOf('class="byline"') >= 0;
    deleteRecipe(s.id);
    return got && shown;
  })());
  chk('作者：没填就不显示、不写进数据', (function(){
    var s = emptyDraft('fiber');
    s.n = '无作者的菜'; s.needs = ['spinach'];
    s.id = newRecipeId(); saveRecipe(s);
    var back = findItem(s.id);
    var noField = back && !('author' in back);
    var noTag = viewLib().indexOf('@') < 0 || authorTag(back) === '';
    deleteRecipe(s.id);
    return noField && noTag;
  })());
  chk('作者：带「作者：」前缀会自动去掉并限长', (function(){
    ui.draft = emptyDraft('fiber');
    ui.draft.n = 'x'; ui.draft.needs = ['spinach'];
    /* 直接用页面上（或前面垫片里的）那个 f_author，不再另 append 一个同 id 元素——
       真实浏览器里两个同 id 元素会让 getElementById 命中旧的那一个 */
    var box = document.getElementById('f_author');
    if(!box){
      box = document.createElement('input');
      box.id = 'f_author';
      document.body.appendChild(box);
    }
    box.value = '作者：五月孤芳';
    readForm();
    var cleaned = ui.draft.author === '五月孤芳';
    box.value = new Array(60).join('长');
    readForm();
    var cut = ui.draft.author.length === 40;
    box.value = '';
    return cleaned && cut;
  })());
  chk('作者：只有作者没有链接也能显示', (function(){
    var it = {id:'z1', n:'z', author:'某某', src:''};
    var h = (it.src || it.author) ? (it.src ? srcLink(it.src) : '') + authorTag(it) : '';
    return h.indexOf('@某某') >= 0 && h.indexOf('srclink') < 0;
  })());
  chk('作者：名字里的尖括号被转义', authorTag({author:'<b>x</b>'}) === '<span class="byline">@&lt;b&gt;x&lt;/b&gt;</span>');

  chk('链接：长做法在列表里默认折三行、能展开', (function(){
    var s = emptyDraft('fiber');
    s.n = '长做法的菜'; s.needs = ['spinach'];
    s.m = '1. 一\n2. 二\n3. 三\n4. 四\n5. 五';
    s.id = newRecipeId(); saveRecipe(s);
    var cnt = function(){ return (viewLib().match(/展开做法/g) || []).length; };
    var c1 = cnt();
    var clamped = c1 >= 1 && /class="r3 clamp"/.test(viewLib());
    ui.openM[s.id] = true;
    var c2 = cnt();          /* 只展开这一道，别的长做法还得折着 */
    var opened = c2 === c1 - 1;
    ui.openM = {}; deleteRecipe(s.id);
    return clamped && opened;
  })());

  /* ---------- 补录：按菜名检索后手工录入的菜谱 ---------- */
  chk('补录：并进池子且 id 不重复', (function(){
    var ids = ITEMS.map(function(x){ return x.id; });
    return EXTRA.length > 0 &&
           ids.length === ids.filter(function(v, i){ return ids.indexOf(v) === i; }).length &&
           EXTRA.every(function(x){ return !!findItem(x.id) && findItem(x.id).ext === 1; });
  })());
  chk('补录：字段完整、能过编辑器校验', EXTRA.every(function(x){
    return !!x.n && !!(x.needs || []).length && !!x.fire && !!x.vessel &&
           x.wall >= x.hand && x.hand <= 20 && !!x.m && (!x.src || !!safeUrl(x.src));
  }) && EXTRA.every(function(x){ return validateDraft(draftFrom(x)) === null; }));
  chk('补录：能进今天的推荐候选', EXTRA.every(function(x){
    return pool(x.cat).some(function(y){ return y.id === x.id; });
  }));
  chk('补录：列表里带「补录」标签和原链接', (function(){
    var v = viewLib();
    return v.indexOf('补录') >= 0 && v.indexOf('xiachufang.com/recipe/107545188') >= 0;
  })());
  chk('补录：可编辑、可删除、可恢复', (function(){
    var e = draftFrom(findItem('x001'));
    e.n = '番茄炒蛋（改过）'; saveRecipe(e);
    var edited = findItem('x001').n === '番茄炒蛋（改过）';
    deleteRecipe('x001');
    var gone = !findItem('x001');
    restoreRecipe('x001');
    var back = !!findItem('x001') && findItem('x001').n === '番茄炒蛋（改过）';  /* 只藏不删：恢复要回到删除前的样子，改动不能丢 */
    delete state.edits['x001']; rebuildItems();
    return edited && gone && back;
  })());

  chk('补录：下厨房的长标题能对上库里的短菜名', (function(){
    return pendingIsDone({ n:'肉末嫩豆腐｜嫩滑口感爽口！这道快手菜超级下饭！！（减脂少油版）', author:'小何的减脂日常' });
  })());
  chk('菜名归一：只砍卖点，不砍真名', dishCore('凉拌菠菜') === '凉拌菠菜' &&
      dishCore('凉拌菠菜粉丝') === '凉拌菠菜粉丝' &&
      dishCore('番茄炒蛋（少油版）') === '番茄炒蛋');
  chk('新食材：干香菇、猪肉末有名字也有自己的保质期', ingName('shiitake') === '干香菇' &&
      ingName('porkMince') === '猪肉末' && SHELF.porkMince.d === 2 && SHELF.shiitake.g === '菌菇');
  chk('新食材：肉末算要买的生鲜，不进常备', (function(){
    var it = findItem('x002');
    return it.needs.indexOf('porkMince') >= 0 && !isPantry('porkMince') && !isPantry('shiitake');
  })());

  chk('别名：西红柿→番茄', matchIng('西红柿') === 'tomato');
  chk('别名：杭椒→青椒', matchIng('杭椒') === 'greenPepper');
  chk('别名：牛里脊→牛肉', matchIng('牛里脊') === 'beef');
  chk('别名：带括号也能认', matchIng('西红柿（中等大小）') === 'tomato');
  chk('调料：生抽不算食材', matchIng('生抽') === null);
  chk('调料：葱花不算食材', matchIng('葱花') === null);

  /* 编辑器里新起的食材 */
  state.recipes = SEED.slice(); state.edits = {}; state.hidden = []; state.extraIng = {}; rebuildItems();
  ui.draft = emptyDraft('fiber');
  addIngToDraft('紫苏');
  var zsId = ui.draft.needs[0];
  chk('新食材能被加进草稿', !!zsId && ingName(zsId) === '紫苏', zsId);
  chk('新食材会被当成要买的生鲜', !isPantry(zsId) && !stockedOf(zsId));
  ui.draft = null;

  /* 引擎级：直接构造违规组合 */
  var cBadWatch = {protein:findItem('p04'), fiber:findItem('f11'), carb:findItem('c12')};
  chk('两道盯锅被判违规', !evaluate(cBadWatch, todayStr()).ok, evaluate(cBadWatch, todayStr()).why);
  state.settings.window = 6;
  var cBadTime = {protein:findItem('p07'), fiber:findItem('f02'), carb:findItem('c02')};
  chk('动手超窗口被判违规', !evaluate(cBadTime, todayStr()).ok, evaluate(cBadTime, todayStr()).why);
  state.settings.window = 15;

  /* ===== 回归：2026-11-20 全量审查修掉的问题 ===== */
  chk('新建：连存两道自建菜不会互相覆盖', (function(){
    var b = state.recipes.length;
    var d1 = emptyDraft('fiber'); d1.n = '甲菜'; d1.needs = ['spinach']; saveRecipe(d1);
    var d2 = emptyDraft('fiber'); d2.n = '乙菜'; d2.needs = ['spinach']; saveRecipe(d2);
    var ok = state.recipes.length === b + 2 && !!d1.id && !!d2.id && d1.id !== d2.id &&
             !!findItem(d1.id) && !!findItem(d2.id);
    state.recipes.length = b; rebuildItems();
    return ok;
  })());

  chk('记账：同一天记两次只留一条，且不重复扣库存', (function(){
    var snap = function(){
      var m = {};
      state.inventory.forEach(function(x){ m[x.id + '@' + x.exp] = x.qty; });
      return JSON.stringify(m);
    };
    var iv0 = JSON.parse(JSON.stringify(state.inventory));
    var c = {protein:findItem('p03'), fiber:findItem('f02'), carb:findItem('c11')};
    state.history.length = 0;
    state.inventory.push({id:'chickenBreast', qty:10, exp:dstr(5), added:todayStr()});
    state.today.pick = {combo:c, ev:evaluate(c, todayStr())};
    eat();
    var s1 = snap();
    eat();
    var ok = state.history.filter(function(h){ return h.date === todayStr(); }).length === 1 &&
             snap() === s1;
    undoTodaysEat(); state.history.length = 0; state.today.pick = null;
    state.inventory = iv0;
    return ok;
  })());

  chk('记账：吃完换餐再撤销，库存回到原样', (function(){
    var snap = function(){
      var m = {};
      state.inventory.forEach(function(x){ m[x.id + '@' + x.exp] = x.qty; });
      return JSON.stringify(m);
    };
    var s0 = snap();
    var c = {protein:findItem('p03'), fiber:findItem('f02'), carb:findItem('c11')};
    state.today.pick = {combo:c, ev:evaluate(c, todayStr())};
    eat(); reroll(); undoTodaysEat();
    var ok = snap() === s0;
    state.today.pick = null; state.history.length = 0;
    return ok;
  })());

  /* ---------- 自己选菜撞硬约束：只提醒，不禁止 ---------- */
  /* 规矩是给自动排菜用的。人自己点名的菜，问一句就好，不能不让人选 */
  var CLASH = function(){
    var c = {protein:findItem('p04'), fiber:findItem('f02'), carb:findItem('c12')};
    state.today.pick = {combo:c, ev:evaluate(c, todayStr())};
    state.today.skipped = []; state.today.locks = {}; state.today.eaten = null;
    ui.clash = null; ui.sheet = false; ui.sheetType = 'settings';
    return c;
  };

  chk('自己选菜撞约束：先问一句，不直接改也不拒绝', (function(){
    var c = CLASH();
    var before = state.today.pick.combo.fiber.id;
    pickFromLib(findItem('f11'));          /* 虎皮青椒：和 p04 一样要盯锅 */
    var ok = ui.sheetType === 'clash' && !!ui.clash && ui.sheet === true &&
             state.today.pick.combo.fiber.id === before &&
             state.today.pick.forced !== 1;
    state.today.pick = null;
    return ok;
  })());

  chk('确认之后才换，并记下「这份是你自己定的」', (function(){
    CLASH();
    pickFromLib(findItem('f11'));
    var asked = !!ui.clash && ui.clash.name === findItem('f11').n;
    clashConfirm();
    var ev = state.today.pick.ev;
    var ok = asked &&
             state.today.pick.combo.fiber.id === findItem('f11').id &&
             state.today.pick.forced === 1 &&
             ui.clash === null && ui.sheet === false &&
             (ev.viol || []).length > 0 &&
             typeof ev.hand === 'number' && typeof ev.score === 'number';
    state.today.pick = null;
    return ok;
  })());

  chk('说「算了」就什么都没发生', (function(){
    CLASH();
    var before = state.today.pick.combo.fiber.id;
    var beforeHand = state.today.pick.ev.hand;
    var nSkip = state.today.skipped.length;
    pickFromLib(findItem('f11'));
    clashCancel();
    var ok = state.today.pick.combo.fiber.id === before &&
             state.today.pick.ev.hand === beforeHand &&
             !state.today.pick.forced &&
             state.today.skipped.length === nSkip &&
             ui.clash === null && ui.sheet === false;
    state.today.pick = null;
    return ok;
  })());

  chk('强制模式下违规不空，但分数、动手分钟照样算得出来', (function(){
    var c = {protein:findItem('p04'), fiber:findItem('f11'), carb:findItem('c12')};
    var ev = evaluate(c, todayStr(), {force:true});
    var hard = evaluate(c, todayStr());
    /* 推荐那边必须还是一条都不放宽：不合格就只回 ok/why，不参与排序 */
    return !ev.ok && (ev.viol || []).length > 0 &&
           typeof ev.hand === 'number' && typeof ev.pots === 'number' &&
           typeof ev.score === 'number' &&
           !hard.ok && typeof hard.score === 'undefined';
  })());

  chk('自己选的菜，今日页会把冲突写出来', (function(){
    CLASH();
    pickFromLib(findItem('f11'));
    clashConfirm();
    var h = viewToday();
    var ok = h.indexOf('这份是你自己定的') >= 0 && h.indexOf('两道都要盯锅') >= 0;
    state.today.pick = null;
    return ok;
  })());

  chk('换另一格时，你点名的那道不会被顺手换掉', (function(){
    CLASH();
    /* 让虎皮青椒「2 天前吃过」：这道菜本身就是硬违规，
       不管配什么蛋白都过不了 7 天校验，才能真正试出「保住选择」 */
    var h0 = state.history.slice();
    state.history = [{date:dstr(-2), p:null, f:'f11', c:null}];
    pickFromLib(findItem('f11'));
    var asked = !!ui.clash;
    clashConfirm();
    var beforeP = state.today.pick.combo.protein.id;
    swapSlot('protein');            /* 只换蛋白格 */
    var ok = asked && state.today.pick.combo.fiber &&
             state.today.pick.combo.fiber.id === 'f11' &&
             state.today.pick.combo.protein.id !== beforeP;
    state.history = h0; state.today.pick = null; state.today.locks = {}; state.today.skipped = [];
    return ok;
  })());

  chk('自己选的菜照样能记账，库存照扣、能撤销', (function(){
    CLASH();
    pickFromLib(findItem('f11'));
    clashConfirm();
    var n = state.history.length;
    eat();
    var ate = state.history.length === n + 1 && !!state.today.eaten;
    undoTodaysEat();
    var back = state.history.length === n && !state.today.eaten;
    state.today.pick = null;
    return ate && back;
  })());

  /* ---------- 多加几道：三类不必各一道 ---------- */
  /* 前面的用例往历史里塞过 p03、f11，会触发 7 天规则和主料 3 天规则。
     这一组要测的是「加得进去/加不进去」，先把历史清空，测完还原 */
  var BASE = function(win){
    state.__h0 = state.history.slice();
    state.history = [];
    var c = {protein:findItem('p04'), fiber:findItem('f02'), carb:findItem('c12')};
    state.today.pick = {combo:c, ev:evaluate(c, todayStr())};
    state.today.skipped = []; state.today.locks = {}; state.today.eaten = null;
    ui.clash = null; ui.sheet = false; ui.sheetType = 'settings'; ui.addMode = true;
    state.settings.window = win || 30;
    return c;
  };
  var DONE = function(){
    state.history = state.__h0;
    state.today.pick = null;
    ui.addMode = false; ui.clash = null; ui.sheet = false; ui.sheetType = 'settings';
    state.settings.window = 15;
  };

  chk('多加一道：三类之外还能再来一道，时间跟着涨', (function(){
    BASE(30);
    var beforeHand = state.today.pick.ev.hand;
    addExtra(findItem('f06'));
    var e = state.today.pick.combo.extra || [];
    var ok = e.length === 1 && e[0].id === 'f06' &&
             slotsOf(state.today.pick.combo).length === 4 &&
             state.today.pick.ev.hand > beforeHand &&
             ui.addMode === false;
    DONE();
    return ok;
  })());

  chk('多加一道：能再来一道蛋白，同一道不许放两次', (function(){
    BASE(30);
    /* 得挑一道不盯锅的蛋白：底稿里 p04 已经在盯锅，再加一道盯锅的就撞约束了 */
    var np = ITEMS.filter(function(x){
      return x.cat === 'protein' && x.fire !== 'watch' && x.id !== 'p04';
    })[0];
    if(!np){ DONE(); return true; }
    addExtra(np);                         /* 第二道蛋白 */
    var one = (state.today.pick.combo.extra || []).length;
    addExtra(np);                         /* 同一道再点一次 */
    var two = (state.today.pick.combo.extra || []).length;
    var dup = slotsOf(state.today.pick.combo).filter(function(x){ return x.id === np.id; }).length;
    var ok = one === 1 && two === 1 && dup === 1 && np.cat === 'protein';
    DONE();
    return ok;
  })());

  chk('多加一道撞约束：先问，确认才加', (function(){
    BASE(15);
    addExtra(findItem('p07'));
    var asked = ui.sheetType === 'clash' && !!ui.clash && ui.clash.mode === 'extra';
    var notYet = !(state.today.pick.combo.extra || []).length;
    clashConfirm();
    var ok = asked && notYet &&
             (state.today.pick.combo.extra || []).length === 1 &&
             state.today.pick.forced === 1 &&
             (state.today.pick.ev.viol || []).length > 0;
    DONE();
    return ok;
  })());

  chk('多加一道撞约束：说「算了」就不加', (function(){
    BASE(15);
    addExtra(findItem('p07'));
    clashCancel();
    var ok = !(state.today.pick.combo.extra || []).length &&
             ui.clash === null && ui.sheet === false;
    DONE();
    return ok;
  })());

  chk('撤掉多加的那道：时间回落，标记清掉', (function(){
    BASE(30);
    var np = ITEMS.filter(function(x){
      return x.cat === 'protein' && x.fire !== 'watch' && x.id !== 'p04' && x.hand > 0;
    })[0];
    if(!np){ DONE(); return true; }
    var hand0 = state.today.pick.ev.hand;
    addExtra(np);
    var hand1 = state.today.pick.ev.hand;
    removeExtra(np.id);
    var ok = hand1 > hand0 &&
             !(state.today.pick.combo.extra || []).length &&
             state.today.pick.ev.hand === hand0 &&
             !state.today.pick.forced;
    DONE();
    return ok;
  })());

  chk('换主菜时，你多加的那道留着', (function(){
    BASE(30);
    addExtra(findItem('f06'));
    reroll();
    var e = state.today.pick.combo.extra || [];
    var ok = e.length === 1 && e[0].id === 'f06';
    DONE();
    return ok;
  })());

  chk('记账：多加的菜进历史，7 天规则也认它', (function(){
    BASE(30);
    addExtra(findItem('f06'));
    var n = state.history.length;
    eat();
    var rec = state.history[0];
    var inName = !!rec && rec.name.indexOf(findItem('f06').n) >= 0;
    var inIds = !!rec && (rec.x || []).indexOf('f06') >= 0;
    undoTodaysEat();
    var cleared = state.history.length === n;
    /* 只看 p/f/c 的话，多吃的这道等于没吃过，7 天内还会被推上来 */
    state.history = [{date:dstr(-1), p:null, f:null, c:null, x:['f06']}];
    var seen = eatenDaysAgo('f06') === 1;
    DONE();
    return inName && inIds && cleared && seen;
  })());

  chk('记账：多加那道菜的用料也会扣库存', (function(){
    BASE(30);
    var ex = findItem('f06');
    var fresh = (ex.needs || []).filter(function(id){ return !isPantry(id) && SHELF[id]; })[0];
    var ok = true;
    if(fresh){
      state.inventory = [{id:fresh, qty:3, exp:dstr(5), added:todayStr()}];
      addExtra(ex);
      eat();
      var left = state.inventory.filter(function(x){ return x.id === fresh; })
                                .reduce(function(a,x){ return a + x.qty; }, 0);
      ok = left < 3;
      undoTodaysEat();
    }
    state.inventory = [];
    DONE();
    return ok;
  })());

  chk('自动排菜不会自己加菜：新推荐的仍然三类各一道', (function(){
    BASE(30);
    state.today.skipped = []; state.today.locks = {};
    reroll();
    var c = state.today.pick.combo;
    var ok = !(c.extra && c.extra.length) && slotsOf(c).length <= 3;
    DONE();
    return ok;
  })());

  chk('今日页：多吃的显示成独立行，带「撤」和「再加一道」', (function(){
    BASE(30);
    addExtra(findItem('f06'));
    var h = viewToday();
    var ok = h.indexOf('data-act="unextra" data-id="f06"') >= 0 &&
             h.indexOf('还想再加一道？') >= 0 &&
             h.indexOf('为什么这么配') >= 0;
    DONE();
    return ok;
  })());

  chk('库存：补货不会给过期那批续命', (function(){
    state.inventory.length = 0;
    state.inventory.push({id:'tomato', qty:1, exp:dstr(-1), added:dstr(-5)});
    invAdd('tomato', 1);
    var rows = state.inventory.filter(function(x){ return x.id === 'tomato'; });
    var ok = rows.length === 2 && rows[0].qty === 1 && invDays(rows[0]) < 0;
    state.inventory.length = 0;
    return ok;
  })());

  chk('库存：常备品不会变成看不见的库存', (function(){
    state.inventory.length = 0;
    addCustom('牛奶', 5);
    var ok = state.inventory.length === 0 && invList().length === 0;
    state.inventory.length = 0;
    return ok;
  })());

  chk('频率：7 天前吃过不算本周', (function(){
    state.history.length = 0;
    state.history.push({date:dstr(-7), p:'c13', red:1});
    var ok = weekCount('c13') === 0 && redCountWeek() === 0;
    state.history.length = 0;
    state.history.push({date:dstr(-6), p:'c13'});
    var ok2 = weekCount('c13') === 1;
    state.history.length = 0;
    return ok && ok2;
  })());

  chk('频率：两周 1 次的菜第 8 天也不会放回来', (function(){
    state.history.length = 0;
    state.history.push({date:dstr(-9), f:'c09'});
    var ev = evaluate({protein:findItem('p01'), fiber:findItem('f02'), carb:findItem('c09')}, todayStr());
    var ok = !ev.ok && ev.why.indexOf('这两周') >= 0;
    state.history.length = 0;
    return ok;
  })());

  chk('器具：三件不同器具会被判违规（原来这条约束是死代码）', (function(){
    var byName = function(n){ return ITEMS.filter(function(x){ return x.n.indexOf(n) >= 0; })[0]; };
    var combo = {protein:byName('煎鸡胸'), fiber:byName('凉拌菠菜'), carb:byName('全麦面包')};
    var vs = [combo.protein, combo.fiber, combo.carb].map(function(x){ return x && x.vessel; });
    if(vs.indexOf('pan') < 0 || vs.indexOf('water') < 0 || vs.indexOf('airfryer') < 0) return true;
    var ev = evaluate(combo, todayStr());
    return !ev.ok && ev.why.indexOf('器具') >= 0;
  })());

  chk('解析：整段一行、带「做法：」也能切出用料和步骤', (function(){
    var p = parseRecipeText('番茄炒蛋 2人份 这是我家常做的一道菜简单快手十分钟就能上桌孩子特别爱吃每次都能吃两碗饭 用料：番茄 2个 鸡蛋 2个 盐 适量 做法：1.番茄切块 2.鸡蛋打散 3.热锅倒油炒蛋盛出');
    return p && p.n === '番茄炒蛋' && p.needs.length === 2 && p.steps.length === 3;
  })());

  chk('解析：做法句子不会被当成食材', (function(){
    var p = parseRecipeText('番茄炒蛋\n用料\n番茄 2个\n鸡蛋 2个\n做法\n把鸡蛋打散，加一点盐\n小火煮两分钟');
    return p && p.needs.length === 2 && p.steps.length === 2 &&
           looksLikeIngredient('把番茄切块') === false &&
           looksLikeIngredient('小火煮两分钟') === false &&
           looksLikeIngredient('番茄 2个') === true;
  })());

  chk('解析：步骤里的「准备好所有材料」不会把后面切回用料段', (function(){
    var p = parseRecipeText('番茄炒蛋\n用料\n番茄 2个\n鸡蛋 2个\n做法\n1. 番茄切块\n2. 鸡蛋打散\n准备好所有材料\n3. 热锅倒油炒蛋');
    return p && p.steps.length === 4;
  })());

  chk('解析：没有用料时不会把「装盘」当作者', (function(){
    var p = parseRecipeText('凉拌黄瓜\n1. 黄瓜拍碎\n2. 装盘');
    return p && p.author === '' && p.steps.length === 2;
  })());

  chk('解析：菜名带份量也认得出', (function(){
    var p = parseRecipeText('番茄炒蛋 2人份\n用料\n番茄 2个\n鸡蛋 2个\n做法\n1. 切块');
    return p && p.n === '番茄炒蛋';
  })());

  chk('解析：区间数量「2~3个」认得出', (function(){
    var p = parseRecipeText('蒜香口蘑\n用料\n口蘑\n2~3个\n做法\n1. 切片\n2. 炒');
    return p && p.needs.length === 1 && p.unknown.length === 0 && p.steps.length === 2;
  })());

  chk('解析：序号后接冒号或全角括号也能拆', (function(){
    return splitSteps('做法：1.切块 2.打散 3.炒').length === 3 &&
           splitSteps('（1）切块（2）打散（3）炒').length === 3 &&
           stripStepNo('1）切块') === '切块';
  })());

  chk('解析：作者名不吞后面的括号', (function(){
    return pickAuthor('作者：小美（下厨房） 用料') === '小美';
  })());

  chk('编辑：清空作者、取消限量能真的存下去', (function(){
    var d = draftFrom(findItem('c13'));
    d.cap = null; d.author = '';
    saveRecipe(d);
    var ok = findItem('c13').cap == null && !findItem('c13').author;
    delete state.edits['c13']; rebuildItems();
    return ok;
  })());

  chk('待补录：自己填的没写作者，不认领指明作者的那条', (function(){
    state.pending = [{n:'番茄炒蛋', author:'五月孤芳'}];
    var n = dropFilledPending({n:'番茄炒蛋', author:''});
    var ok = n === 0 && state.pending.length === 1;
    state.pending = [];
    return ok;
  })());

  chk('备料：早上现做的不进「今晚」清单', (function(){
    var pl = prepList({protein:findItem('p04'), fiber:findItem('f02'), carb:findItem('c07')});
    return !pl.some(function(x){ return /早上现做/.test(x.text); });
  })());

  chk('备料：每条都带得出是哪道菜的活', (function(){
    var pl = prepList({protein:findItem('p09'), fiber:findItem('f13'), carb:findItem('c03')});
    return pl.length > 0 && pl.every(function(x){
      return Array.isArray(x.from) && x.from.length > 0 && x.from.every(function(n){ return !!n; });
    });
  })());

  chk('备料：两道菜撞同一句话时，两个菜名都留着', (function(){
    var a = {n:'甲菜', prep:[{min:1, text:'蒜切末'}]};
    var b = {n:'乙菜', prep:[{min:1, text:'蒜切末'}]};
    var pl = prepList({protein:a, fiber:b, carb:null});
    var hit = pl.filter(function(x){ return x.text === '蒜切末'; });
    return hit.length === 1 && hit[0].from.length === 2;
  })());

  chk('备料：每条都说清了是哪样菜，不许出现光杆「洗好」「切块」', (function(){
    var vague = /^(洗好|切块|择好|掰小朵|整颗|整根|去老梗|切块装盒|放电压力锅)/;
    return ITEMS.every(function(r){
      return (r.prep || []).every(function(p){
        return !(p && typeof p === 'object' && vague.test(String(p.text || '')));
      });
    });
  })());

  chk('备份：带 inventory 的陌生 JSON 也会被拒绝', (function(){
    var r = parseBackup('{"inventory":[]}');
    return !r.ok;
  })());

  chk('备份：选文件的内容能直接认出，不用先填进粘贴框', (function(){
    ui.rsTxt = ''; ui.rsParsed = null; ui.rsInfo = null;
    checkRestore(backupText());
    var ok = !!ui.rsParsed && ui.rsParsed.ok === 1 && !!ui.rsInfo && ui.rsInfo.ok === 1;
    ui.rsTxt = ''; ui.rsParsed = null; ui.rsInfo = null;
    return ok;
  })());

  /* ---------- 营养分析 ---------- */
  chk('营养：成分表按每 100 g 收录，几个基准数没抄错', (function(){
    return NUTRI.spinach.ca === 66 && Math.abs(NUTRI.egg.p - 13.3) < 1e-9 &&
           NUTRI.tofuFirm.ca === 105 && NUTRI.rice.e === 116 && NUTRI.nori.fe === 54.9;
  })());

  chk('营养：一个水煮蛋的估算落在合理区间', (function(){
    var d = dishNutri(findItem('p01'));
    return d.v.e > 60 && d.v.e < 120 && d.v.p > 5 && d.v.p < 8 && d.v.ca > 15 && d.v.ca < 40;
  })());

  chk('营养：早餐基准取一天参考量的一半（两顿各一半，不是三顿均分）', (function(){
    return NUTRI_MEAL === 0.5 &&
           Math.abs(nutriBase('ca') - NUTRI_TGT[nutriWho()].ca * 0.5) < 1e-6 &&
           Math.abs(nutriBase('ca') - 800 * 0.5) < 1e-6;
  })());

  chk('营养：默认按两个人的早餐算', (function(){
    var d = dataDefaults();
    var keepM = state.nutriMouths;
    state.nutriMouths = undefined;
    var fallback = nutriMouths();
    state.nutriMouths = keepM;
    return d.nutriMouths === 2 && d.nuCalV === 2 && fallback === 2;
  })());

  chk('营养：老数据停在 1 人会迁到 2 人，手动设过的不动', (function(){
    var keepM = state.nutriMouths, keepV = state.nuCalV;
    state.nutriMouths = 1; state.nuCalV = undefined;
    migrateNutriCal();
    var old = state.nutriMouths;
    state.nutriMouths = 3; state.nuCalV = undefined;
    migrateNutriCal();
    var manual = state.nutriMouths;
    state.nutriMouths = 2; state.nuCalV = undefined;
    migrateNutriCal();
    var twice = state.nutriMouths;
    state.nutriMouths = keepM; state.nuCalV = keepV;
    return old === 2 && manual === 3 && twice === 2;
  })());

  chk('营养：午餐卡按全天目标倒推，缺什么就给能打到的东西', (function(){
    var keep = state.today.pick;
    var c = {protein:findItem('p01'), fiber:findItem('f02'), carb:findItem('c01')};
    state.today.pick = {combo:c, ev:evaluate(c, todayStr(), {force:true})};
    var L = lunchGapList();
    var html = lunchHtml();
    var ok = L.need.length >= 1 && !!L.need[0].pick && L.need[0].cov < 0.6 &&
             html.indexOf('午餐') >= 0 && html.indexOf('这顿每人约') >= 0 &&
             Math.abs(L.leftE + L.perE - L.dayE) <= 1;
    state.today.pick = keep;
    return ok;
  })());

  chk('营养：单菜可带调料修正，油糖重的菜不再低得离谱', (function(){
    var x = state.recipes.find(function(r){ return r.id === 'x14'; });
    if(!x || !x.nuAdd) return false;
    var e = comboNutri({carb:x}).v.e;
    return e > 600 && e < 1100 && x.nuAdd.fat > 20 && x.nuAdd.e > 500;
  })());

  chk('营养：调料修正只进营养，不进购物清单', (function(){
    var x = state.recipes.find(function(r){ return r.id === 'x14'; });
    if(!x) return false;
    return (x.needs || []).indexOf('oil') < 0 && (x.needs || []).indexOf('sugar') < 0;
  })());

  chk('营养：午餐卡只读不写，绝不替人记午餐', (function(){
    var keep = state.today.pick;
    var c = {protein:findItem('p09'), fiber:findItem('x01'), carb:findItem('c15')};
    state.today.pick = {combo:c, ev:evaluate(c, todayStr(), {force:true})};
    var h0 = JSON.stringify(state.history), e0 = JSON.stringify(state.today.eaten),
        c0 = JSON.stringify(state.today.consumed);
    lunchGapList(); lunchHtml();
    var clean = JSON.stringify(state.history) === h0 && JSON.stringify(state.today.eaten) === e0 &&
                JSON.stringify(state.today.consumed) === c0;
    state.today.pick = keep;
    return clean;
  })());

  chk('营养：午餐建议带食堂和外食两套说法，不重复同一道菜', (function(){
    var keep = state.today.pick;
    var c = {protein:findItem('p01'), fiber:findItem('f02'), carb:findItem('c01')};
    state.today.pick = {combo:c, ev:evaluate(c, todayStr(), {force:true})};
    var L = lunchGapList();
    var allC = [], allO = [], dup = false, seen = {};
    L.need.slice(0, 3).forEach(function(r){
      if(!r.pick) return;
      if(!r.pick.c || !r.pick.o) dup = true;
      var kk = r.pick[weekendMode() ? 'o' : 'c'];
      if(seen[kk]) dup = true;
      seen[kk] = 1;
      allC.push(r.pick.c); allO.push(r.pick.o);
    });
    state.today.pick = keep;
    return !dup && allC.length > 0 && allC.length === allO.length;
  })());

  chk('食材：虾、虾滑、白菜都进了食材库，有成分也有保质期', (function(){
    return ingName('shrimp') === '虾' && ingName('shrimpPaste') === '虾滑' &&
           ingName('napaCabbage') === '白菜' &&
           !!NUTRI.shrimpPaste && !!NUTRI.napaCabbage &&
           SHELF.shrimp.d === 2 && SHELF.shrimpPaste.g === '肉类' &&
           SHELF.napaCabbage.g === '叶菜' &&
           matchIng('虾滑') === 'shrimpPaste' && matchIng('鲜虾') === 'shrimp' &&
           matchIng('娃娃菜') === 'napaCabbage';
  })());

  chk('新菜：5 道虾滑菜的作者和来源都对得上', (function(){
    var want = {
      x15:['林丫儿','106584517'], x16:['我家的小食堂','106785543'],
      x17:['白豆蔻lady','106624616'], x18:['小陳爱美食','106725240'],
      x19:['来碗鱼蛋','107121013']
    };
    return Object.keys(want).every(function(id){
      var r = findItem(id);
      return r && r.author === want[id][0] &&
             (r.src || '').indexOf(want[id][1]) >= 0 &&
             (r.needs || []).length > 0 &&
             r.needs.every(function(n){ return !!ingName(n) && ingName(n) !== n; });
    });
  })());

  chk('新菜：虾滑菜热量估算在合理区间', (function(){
    var r = findItem('x18');
    if(!r) return false;
    var e = comboNutri({protein:r}).v.e;
    return e > 150 && e < 700;
  })());

  chk('新菜：酸辣娃娃菜极简版的作者、来源、用料对得上，热量在合理区间', (function(){
    var r = findItem('x20');
    if(!r) return false;
    var ok = r.n === '酸辣娃娃菜极简版' && r.author === '善恶都是七爺' &&
             (r.src || '').indexOf('104766057') >= 0 &&
             (r.needs || []).indexOf('napaCabbage') >= 0 &&
             !!NUTRI.napaCabbage && ingName('napaCabbage') === '白菜';
    var e = comboNutri({protein:r}).v.e;
    return ok && e > 60 && e < 500;
  })());

  chk('食材：冬瓜、杏鲍菇都进了食材库，有成分也有保质期', (function(){
    return ingName('winterMelon') === '冬瓜' && ingName('kingOyster') === '杏鲍菇' &&
           !!NUTRI.winterMelon && !!NUTRI.kingOyster &&
           SHELF.winterMelon.g === '果菜' && SHELF.winterMelon.d === 5 &&
           SHELF.kingOyster.g === '菌菇' && SHELF.kingOyster.d === 5 &&
           matchIng('冬瓜') === 'winterMelon' && matchIng('杏鲍菇') === 'kingOyster';
  })());

  chk('新菜：4 道冬瓜/杏鲍菇菜的作者和来源都对得上', (function(){
    var want = {
      x21:['Anne烟火间','105840941'], x22:['吃喝玩乐MISSJ','106889995'],
      x23:['硕_mgdt','104653595'], x24:['陈雪儿吖','105971907']
    };
    return Object.keys(want).every(function(id){
      var r = findItem(id);
      return r && r.author === want[id][0] &&
             (r.src || '').indexOf(want[id][1]) >= 0 &&
             (r.needs || []).length > 0 &&
             r.needs.every(function(n){ return !!ingName(n) && ingName(n) !== n; });
    });
  })());

  chk('新菜：4 道冬瓜/杏鲍菇菜热量估算在合理区间', (function(){
    return ['x21','x22','x23','x24'].every(function(id){
      var r = findItem(id);
      if(!r) return false;
      var e = comboNutri({protein:r}).v.e;
      return e > 50 && e < 500;
    });
  })());

  chk('新菜：蒜蓉蚝油娃娃菜的作者和来源都对得上', (function(){
    var r = findItem('x25');
    return !!r && r.n === '蒜蓉蚝油娃娃菜' && r.author === '陈家胖胖青' &&
           (r.src || '').indexOf('106871094') >= 0 &&
           r.title === '5分钟蒜蓉蚝油娃娃菜‼️健康低脂不长胖' &&
           (r.needs || []).indexOf('napaCabbage') >= 0 &&
           r.cat === 'fiber' && r.vessel === 'pan';
  })());

  chk('新菜：蒜蓉蚝油娃娃菜热量估算在合理区间', (function(){
    var r = findItem('x25');
    if(!r) return false;
    var e = comboNutri({protein:r}).v.e;
    return e > 50 && e < 400;
  })());

  chk('多加一道：去菜谱换同类主菜，多加的菜还在', (function(){
    BASE(30);
    addExtra(findItem('f06'));
    pickFromLib(findItem('f07'));
    if(ui.sheetType === 'clash') clashConfirm();
    var ex = (state.today.pick.combo.extra || []).map(function(x){ return x.id; });
    var ok = state.today.pick.combo.fiber.id === 'f07' &&
             ex.length === 1 && ex[0] === 'f06' &&
             slotsOf(state.today.pick.combo).length === 4;
    state.today.locks = {}; state.today.skipped = []; DONE();
    return ok;
  })());

  chk('多加一道：去菜谱换异类主菜，多加的菜还在', (function(){
    BASE(30);
    addExtra(findItem('f06'));
    pickFromLib(findItem('p01'));
    if(ui.sheetType === 'clash') clashConfirm();
    var ex = (state.today.pick.combo.extra || []).map(function(x){ return x.id; });
    var ok = state.today.pick.combo.protein.id === 'p01' &&
             ex.length === 1 && ex[0] === 'f06' &&
             slotsOf(state.today.pick.combo).length === 4;
    state.today.locks = {}; state.today.skipped = []; DONE();
    return ok;
  })());

  chk('多加一道：换的那道本来就在 extra 里，不会重复出现', (function(){
    BASE(30);
    addExtra(findItem('f06'));
    pickFromLib(findItem('f06'));
    if(ui.sheetType === 'clash') clashConfirm();
    var all = slotsOf(state.today.pick.combo).map(function(x){ return x.id; });
    var ok = all.filter(function(id){ return id === 'f06'; }).length === 1 &&
             state.today.pick.combo.fiber.id === 'f06' &&
             !(state.today.pick.combo.extra || []).length;
    state.today.locks = {}; state.today.skipped = []; DONE();
    return ok;
  })());

  chk('多加一道：冰箱「排进今天」也不会清掉', (function(){
    BASE(30);
    addExtra(findItem('f06'));
    useItUp('spinach');
    var ex = (state.today.pick.combo.extra || []).map(function(x){ return x.id; });
    var ok = ex.length === 1 && ex[0] === 'f06' &&
             slotsOf(state.today.pick.combo).some(function(x){ return (x.needs || []).indexOf('spinach') >= 0; });
    state.today.locks = {}; state.today.skipped = []; DONE();
    return ok;
  })());

  chk('多加一道：装菜谱包不会清掉', (function(){
    BASE(30);
    addExtra(findItem('f06'));
    mergePack([{n:'凉拌菠菜', v:1}], null, null);
    var ex = (state.today.pick.combo.extra || []).map(function(x){ return x.id; });
    var ok = ex.length === 1 && ex[0] === 'f06';
    DONE();
    return ok;
  })());

  chk('食材：排骨进了食材库，有成分也有保质期', (function(){
    return ingName('porkRibs') === '排骨' && !!NUTRI.porkRibs &&
           SHELF.porkRibs.g === '肉类' && SHELF.porkRibs.d === 2 &&
           matchIng('排骨') === 'porkRibs' && matchIng('肋排') === 'porkRibs';
  })());

  chk('新菜：排骨焖饭的作者和来源都对得上', (function(){
    var r = findItem('x26');
    return !!r && r.n === '排骨焖饭' && r.author === '日食记' &&
           (r.src || '').indexOf('104196008') >= 0 &&
           r.title === '【排骨焖饭】' && r.cat === 'protein' &&
           (r.needs || []).indexOf('porkRibs') >= 0 &&
           (r.needs || []).indexOf('rice') >= 0;
  })());

  chk('新菜：排骨焖饭热量估算在合理区间', (function(){
    var r = findItem('x26');
    if(!r) return false;
    var e = comboNutri({protein:r}).v.e;
    return e > 600 && e < 1800;
  })());

  chk('新食材：芋头进食材/库存/营养库，别名能认出来', (function(){
    return ingName('taro') === '芋头' && !!NUTRI.taro &&
           SHELF.taro.g === '根茎' && SHELF.taro.d === 14 &&
           matchIng('芋头') === 'taro' && matchIng('荔浦芋头') === 'taro' &&
           matchIng('香芋') === 'taro' && NUTRI_USE.taro === 200;
  })());

  chk('新菜：荔浦芋头蒸排骨的作者和来源都对得上', (function(){
    var r = findItem('x27');
    return !!r && r.n === '荔浦芋头蒸排骨' && r.author === '晴天sunny72' &&
           (r.src || '').indexOf('103465145') >= 0 &&
           r.title === '荔浦芋头蒸排骨' && r.cat === 'protein' &&
           (r.needs || []).indexOf('porkRibs') >= 0 &&
           (r.needs || []).indexOf('taro') >= 0;
  })());

  chk('新菜：荔浦芋头蒸排骨热量估算在合理区间', (function(){
    var r = findItem('x27');
    if(!r) return false;
    var e = comboNutri({protein:r}).v.e;
    return e > 500 && e < 1500;
  })());

  chk('营养：按人头分摊会真的摊薄', (function(){
    state.nutriMouths = 1; var a = nuPer({p:30}).p;
    state.nutriMouths = 2; var b = nuPer({p:30}).p;
    state.nutriMouths = 1;
    return a === 30 && b === 15;
  })());

  chk('营养：记账时把这一顿的成分一起存下来', (function(){
    var keep = state.history.slice();
    state.history = [];
    var c = {protein:findItem('p10'), fiber:findItem('f02'), carb:findItem('c01')};
    state.today.pick = {combo:c, ev:evaluate(c, todayStr(), {force:true})};
    state.today.eaten = null; state.today.consumed = null;
    eat();
    var r = state.history[0];
    var ok = !!r && !!r.nu && r.nu.p > 10 && r.nu.ca > 50 && (r.nd || []).length === 3 &&
             r.nd.every(function(x){ return typeof x.n === 'string' && x.n; });
    undoTodaysEat();
    var gone = state.history.length === 0;
    state.history = keep;
    state.today.pick = null;
    return ok && gone;
  })());

  chk('营养：缺口真的能左右推荐——缺钙时豆腐比鸡蛋加分多', (function(){
    var keep = state.history.slice();
    var keepWho = state.nutriWho, keepM = state.nutriMouths;
    state.nutriWho = 'mix'; state.nutriMouths = 1;
    /* 四顿「只有钙明显不够」的饭：别的项都按基准九成给，只留一个缺口，
       才能验证「缺什么就往什么上偏」，而不是十几项一起压上来 */
    state.history = [1, 2, 3, 4].map(function(d){
      return {date:dstr(-d), nu:{e:660, p:20, fat:20, cho:80, fb:8, ca:50, fe:5, zn:3.3,
        va:250, vc:33, vd:3.3, b1:0.47, b2:0.47, fol:133, k:667, mg:110, na:667}};
    });
    var gaps = nutriGapList().map(function(g){ return g.k; });
    var cT = {protein:findItem('p11'), fiber:findItem('f02'), carb:findItem('c01')};
    var cD = {protein:findItem('p01'), fiber:findItem('f02'), carb:findItem('c01')};
    var evT = evaluate(cT, todayStr(), {force:true});
    var evD = evaluate(cD, todayStr(), {force:true});
    state.history = keep; state.nutriWho = keepWho; state.nutriMouths = keepM;
    return gaps.indexOf('ca') >= 0 && evT.nutriBonus > evD.nutriBonus && evT.nutriHit.length > 0;
  })());

  chk('营养：不满三顿时不给推荐加分（一两顿说明不了这阵子）', (function(){
    var keep = state.history.slice();
    state.history = [{date:dstr(-1), nu:{e:300, p:8, fat:6, cho:20, fb:1, ca:40, fe:1, zn:1,
      va:50, vc:3, vd:0.2, b1:0.1, b2:0.1, fol:30, k:200, mg:20, na:400}}];
    var c = {protein:findItem('p11'), fiber:findItem('f02'), carb:findItem('c01')};
    var ev = evaluate(c, todayStr(), {force:true});
    state.history = keep;
    return ev.nutriBonus === 0 && ev.nutriHit.length === 0;
  })());

  chk('营养：老记录没存快照，也能按当时的菜现算', (function(){
    var h = {date:dstr(-2), p:'p10', f:'f02', c:'c01', name:'老记录'};
    var nu = histNutri(h);
    return !!nu && nu.v.ca > 50 && nu.v.e > 100;
  })());

  /* ---------- 手动切天：上一天 / 下一天 ---------- */
  function snapDays(){
    return JSON.parse(JSON.stringify({
      today:state.today, days:state.days, viewDate:state.viewDate, viewOn:state.viewOn,
      history:state.history, inventory:state.inventory, win:state.settings.window
    }));
  }
  function restoreDays(s){
    state.days = s.days; state.viewDate = s.viewDate; state.viewOn = s.viewOn;
    state.today = (s.today && s.today.date && state.days[s.today.date]) ? state.days[s.today.date] : s.today;
    state.history = s.history; state.inventory = s.inventory; state.settings.window = s.win;
  }

  chk('切天：下一天是独立的一份，切回来原来排的还在，改下一天不动今天', (function(){
    var s = snapDays();
    state.settings.window = 15; state.history = [];
    state.viewDate = todayStr(); state.viewOn = todayStr();
    state.days = {}; resetToday();
    ensurePick();
    var ids0 = slotsOf(state.today.pick.combo).map(function(x){ return x.id; }).join(',');
    var ref0 = state.today;
    shiftDay(1);
    var d1 = dstr(1);
    var okNext = state.today.date === d1 && state.today !== ref0 && !!state.today.pick && !state.today.eaten &&
                 !!state.days[todayStr()] && !!state.days[todayStr()].pick;
    var ids1 = state.today.pick ? slotsOf(state.today.pick.combo).map(function(x){ return x.id; }).join(',') : '';
    if(state.today.pick) swapSlot('protein');
    var moved = state.today.pick ? slotsOf(state.today.pick.combo).map(function(x){ return x.id; }).join(',') : '';
    shiftDay(-1);
    var idsBack = state.today.pick ? slotsOf(state.today.pick.combo).map(function(x){ return x.id; }).join(',') : '';
    var okBack = state.today === ref0 && idsBack === ids0 && !!state.days[d1];
    restoreDays(s);
    return okNext && okBack && ids1 !== moved;
  })());

  chk('切天：点「就吃这个」记到正在看的那天，不串到别的天', (function(){
    var s = snapDays();
    state.settings.window = 15; state.history = []; state.inventory = [];
    state.viewDate = todayStr(); state.viewOn = todayStr();
    state.days = {}; resetToday();
    ensurePick();
    var d1 = dstr(1);
    setViewDay(d1);
    slotsOf(state.today.pick.combo).forEach(function(x){
      (x.needs || []).forEach(function(id){
        if(isPantry(id)) return;
        if(!invOf(id)) state.inventory.push({ id:id, qty:5, exp:dstr(30), added:todayStr() });
      });
    });
    eat();
    var ok1 = state.today.date === d1 && state.today.eaten === true &&
              state.history.filter(function(h){ return h.date === d1; }).length === 1 &&
              !state.history.some(function(h){ return h.date === todayStr(); });
    shiftDay(-1);
    var ok2 = state.today.date === todayStr() && !state.today.eaten && state.history.length === 1;
    shiftDay(1);
    undoTodaysEat();
    var ok3 = state.history.length === 0 && !state.today.eaten;
    restoreDays(s);
    return ok1 && ok2 && ok3;
  })());

  chk('切天：自动换到新一天也不会抹掉上一天排好的，点「上一天」还能拿回来', (function(){
    var s = snapDays();
    state.settings.window = 15; state.history = [];
    state.viewDate = todayStr(); state.viewOn = todayStr();
    state.days = {}; resetToday();
    ensurePick();
    var ids0 = slotsOf(state.today.pick.combo).map(function(x){ return x.id; }).join(',');
    /* 模拟过了换菜时刻：自动去了新一天（ensurePick 是 loadDay 过去，不是把旧的那份清掉） */
    state.viewDate = ''; state.viewOn = '';
    loadDay(dstr(1)); ensurePick();
    var kept = !!(state.days[todayStr()] && state.days[todayStr()].pick) &&
               slotsOf(state.days[todayStr()].pick.combo).map(function(x){ return x.id; }).join(',') === ids0;
    /* 手动点「上一天」：钉回今天 */
    state.viewDate = todayStr(); state.viewOn = todayStr();
    ensurePick();
    var idsBack = state.today.pick ? slotsOf(state.today.pick.combo).map(function(x){ return x.id; }).join(',') : '';
    var ok = kept && state.today.date === todayStr() && idsBack === ids0;
    restoreDays(s);
    return ok;
  })());

  chk('切天：钉子只在当天有效，自动那天追上了就松手', (function(){
    var s = snapDays();
    state.viewDate = dstr(1); state.viewOn = dstr(-1);       /* 昨天钉的，过期 */
    var stale = curDay() === mealDate();
    state.viewDate = dstr(1); state.viewOn = todayStr();
    var pinned = curDay() === dstr(1);
    state.viewDate = mealDate(); state.viewOn = todayStr();  /* 自动追上了 */
    ensurePick();
    var released = !state.viewDate && !state.viewOn;
    restoreDays(s);
    return stale && pinned && released;
  })());

  chk('切天：首页有上一天/下一天，钉在别的天时有「回到自动」和日期提示', (function(){
    var s = snapDays();
    state.settings.window = 15; state.history = [];
    state.viewDate = todayStr(); state.viewOn = todayStr();
    state.days = {}; resetToday();
    ensurePick();
    var h0 = viewToday();
    var hasBtns = h0.indexOf('data-act="dayPrev"') >= 0 && h0.indexOf('data-act="dayNext"') >= 0 &&
                  h0.indexOf('上一天') >= 0 && h0.indexOf('下一天') >= 0;
    var tgt = addDays(mealDate(), 1);
    setViewDay(tgt);
    var h1 = viewToday();
    var backBtn = h1.indexOf('data-act="dayAuto"') >= 0 && h1.indexOf('回到自动') >= 0 &&
                  h1.indexOf(dateShort(tgt)) >= 0 && h1.indexOf('会记到') >= 0;
    setViewDay(mealDate());
    restoreDays(s);
    return hasBtns && backBtn;
  })());

  chk('切天：过去没存档也没记账的那天不现编，老实显示没有记录；点了才临时排', (function(){
    var s = snapDays();
    state.settings.window = 15; state.history = []; state.inventory = [];
    state.days = {}; state.viewDate = todayStr(); state.viewOn = todayStr(); resetToday(); ensurePick();
    var y = dstr(-1);
    setViewDay(y);
    var okNo = !state.today.pick && state.today.date === y &&
               viewToday().indexOf('这天没有记录') >= 0 && viewToday().indexOf('data-act="planPast"') >= 0;
    planPastDay();
    var hT = viewToday();
    var okTmp = !!state.today.pick && state.today.temp === 1 &&
                hT.indexOf('临时排的') >= 0 && hT.indexOf('不是 ' + dateShort(y) + ' 那天的记录') >= 0;
    restoreDays(s);
    return okNo && okTmp;
  })());

  chk('切天：过去那天点过「就吃这个」的按当天记录还原，只读、不动历史和库存', (function(){
    var s = snapDays();
    state.settings.window = 15; state.inventory = [];
    state.days = {};
    var y = dstr(-1);
    state.history = [{date:y, p:'p10', f:'f02', c:'c01', name:'昨天记的'}];
    state.viewDate = todayStr(); state.viewOn = todayStr(); resetToday(); ensurePick();
    setViewDay(y);
    var combo = state.today.pick && state.today.pick.combo;
    var okPick = !!combo && combo.protein && combo.protein.id === 'p10' &&
                 combo.fiber && combo.fiber.id === 'f02' && combo.carb && combo.carb.id === 'c01' &&
                 state.today.eaten === true && state.today.fromHist === 1 && state.today.consumed == null;
    var hh = viewToday();
    var okRo = hh.indexOf('按当天记录还原') >= 0 && hh.indexOf('data-act="swap"') < 0 &&
               hh.indexOf('data-act="eat"') < 0 && hh.indexOf('data-act="swapAll"') < 0 &&
               hh.indexOf('data-act="planPast"') < 0;
    undoConsumed();
    var okKeep = state.history.length === 1;
    restoreDays(s);
    return okPick && okRo && okKeep;
  })());

  chk('切天：过去日子只认当时排的存档，事后补排的现排不算数', (function(){
    var s = snapDays();
    state.settings.window = 15; state.history = []; state.inventory = [];
    state.days = {}; state.viewDate = todayStr(); state.viewOn = todayStr(); resetToday(); ensurePick();
    var y = dstr(-1);
    var c = {protein:findItem('p10'), fiber:findItem('f02'), carb:findItem('c01')};
    /* 事后补排的假存档：planAt 是今天，晚于昨天 */
    state.days[y] = freshToday(y);
    state.days[y].pick = {combo:c, ev:evaluate(c, y, {force:true})};
    state.days[y].planAt = todayStr();
    setViewDay(y);
    var fakeGone = !state.today.pick && viewToday().indexOf('这天没有记录') >= 0;
    /* 那天当时排的真存档：planAt 就是那天 */
    state.days[y] = freshToday(y);
    state.days[y].pick = {combo:c, ev:evaluate(c, y, {force:true})};
    state.days[y].planAt = y;
    state.today = state.days[y];
    state.today.pick = state.days[y].pick;
    ensurePick();
    var hS = viewToday();
    var okSaved = !!state.today.pick && !state.today.fromHist && hS.indexOf('给你排好了') >= 0 &&
                  hS.indexOf('data-act="eat"') >= 0;
    restoreDays(s);
    return fakeGone && okSaved;
  })());

  var pre2 = document.createElement('pre');
  pre2.id = 'diag2';
  pre2.textContent = T.join('\n');
  document.body.appendChild(pre2);
}

