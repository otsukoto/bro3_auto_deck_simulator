// ========================================================
// 【武将防御計算エンジン】js/engine-gendef.js (Ver. 2.14)
// 役割：単騎防御2種類（「① 19×19マス自動領地防衛（守勢域）防御力【メイン】」＆「② その拠点の防衛防御力」）の2パス反復最適化、内政官枠主将への一般副将「手動防御内政スキル（無縫郭・聖郭・聖壁等）」自動補完（副将専用鏡不足時にレアリティ倍率SL80%/L70%/UR60%/SR50%/R40%で自動採用）、一般副将のコスト変動誤補正修正＆スロット別天候反映、副次ダメージ文言による誤判定防止、副将「護」ステータス効果（SL60%/L50%/UR40%/SR30%/R20%/UC10%/C5%）＆錬鏡ステータス加算（帝錬鏡100%/天錬鏡85%/神錬鏡70%/大錬鏡60%）対応、守勢域武将への「護」錬鏡最優先アサイン、武将専用スキル（無縫郭・守勢域・守勢等）優先＆守勢域拠点配置時の兵士共用スキル（帝聖郭等）有効化、本拠⇔拠点コスト端数スワップ＆空き枠再充填、副将重複No/同名/レアリティ制限対応
// ========================================================
window.GenDefEngine = (function() {
    var isDefBuff10 = false;
    var isDefGoEnabled = true;
    var defGoBuffValue = 3000;
    var defElevation = 'NORMAL'; // 'NORMAL' (1.0) | 'HIGHLAND' (1.2)
    var defAdjutantMode = 'REASSIGN_ALL';
    var isNanbanMode = false;
    var currentSetup = null;

    var DEF_COLUMNS = ['歩兵', '槍兵', '弓兵', '騎兵', '斧兵', '双兵', '錘兵'];
    var RARITY_RANK = { 'SL': 7, 'L': 6, 'UR': 5, 'SR': 4, 'R': 3, 'UC': 2, 'C': 1 };

    // 副将から付与される「武・護ステータス効果」倍率（レアリティ別）
    var GO_STAT_RARITY_RATES = {
        'SL': 0.60,
        'L':  0.50,
        'UR': 0.40,
        'SR': 0.30,
        'R':  0.20,
        'UC': 0.10,
        'C':  0.05
    };

    var GENERAL_ADJUTANT_RARITY_RATES = {
        'SL': 0.80,
        'L':  0.70,
        'UR': 0.60,
        'SR': 0.50,
        'R':  0.40,
        'UC': 0.30,
        'C':  0.20
    };

    var skillCache = Object.create(null);

    function getRarityRank(r) {
        var key = String(r || 'R').toUpperCase().trim();
        return RARITY_RANK[key] !== undefined ? RARITY_RANK[key] : 3;
    }

    function getGoStatRarityRatio(rarity) {
        var r = String(rarity || 'R').toUpperCase().trim();
        return GO_STAT_RARITY_RATES[r] !== undefined ? GO_STAT_RARITY_RATES[r] : 0.20;
    }

    function getGeneralAdjutantRarityRatio(rarity) {
        var r = String(rarity || 'R').toUpperCase();
        return GENERAL_ADJUTANT_RARITY_RATES[r] !== undefined ? GENERAL_ADJUTANT_RARITY_RATES[r] : 0.40;
    }

    function getEffectiveAdjutantRarity(adjObj) {
        if (!adjObj || typeof adjObj !== 'object') return 'R';
        var fkCard = adjObj.card || adjObj;
        var explicit = fkCard.rarity || adjObj.rarity || (adjObj.info && adjObj.info.rarity);
        if (explicit) return String(explicit).toUpperCase().trim();
        var inf = SharedDB.getMirrorSkillInfo ? SharedDB.getMirrorSkillInfo(fkCard) : null;
        if (inf && inf.rarity) return String(inf.rarity).toUpperCase().trim();
        return 'R';
    }

    function isAdjutantRarityAllowed(masterCard, adjObj) {
        if (!masterCard || !adjObj) return false;
        return getRarityRank(getEffectiveAdjutantRarity(adjObj)) <= getRarityRank(masterCard.rarity);
    }

    function getExactBushoName(obj) {
        if (!obj || typeof obj !== 'object') return '';
        var c = obj.card || obj;
        return String(c.name || obj.name || '').trim().replace(/\s+/g, '');
    }

    function getNormalizedBushoNo(obj) {
        if (!obj || typeof obj !== 'object') return '';
        var c = obj.card || obj;
        var raw = String(c.cardNo || c.card_no || obj.cardNo || obj.card_no || '').trim();
        var digits = raw.replace(/[^0-9]/g, '');
        if (digits) return digits;
        if (c.imageSrc || obj.imageSrc) {
            var mImg = String(c.imageSrc || obj.imageSrc).match(/\/([0-9]+)_/);
            if (mImg) return mImg[1];
        }
        return raw;
    }

    function isAdjutantAllowedByNameAndNo(masterCard, currentAssigned, candObj) {
        if (!masterCard || !candObj) return false;
        var mName = getExactBushoName(masterCard);
        var mNo = getNormalizedBushoNo(masterCard);
        var cName = getExactBushoName(candObj);
        var cNo = getNormalizedBushoNo(candObj);
        if (mName && cName && mName === cName) return false;
        if (mNo && cNo && mNo === cNo) return false;
        if (Array.isArray(currentAssigned)) {
            for (var i = 0; i < currentAssigned.length; i++) {
                var ex = currentAssigned[i];
                if (!ex) continue;
                var exName = getExactBushoName(ex);
                var exNo = getNormalizedBushoNo(ex);
                if (cName && exName && cName === exName) return false;
                if (cNo && exNo && cNo === exNo) return false;
            }
        }
        return true;
    }

    function isSameRarityForMirror(masterCard, adjObj) {
        if (!masterCard || !adjObj) return false;
        var mR = String(masterCard.rarity || '').toUpperCase().trim();
        var aR = getEffectiveAdjutantRarity(adjObj);
        return Boolean(mR && aR && mR === aR);
    }

    function normalizeCountryForMatch(cVal) {
        var s = String(cVal || '').trim();
        return (s === '群' || s === '群雄') ? '他' : s;
    }

    function isSameCountryForMirror(masterCard, adjObj) {
        if (!masterCard || !adjObj) return false;
        var mCountry = normalizeCountryForMatch(masterCard.country);
        var fkCard = adjObj.card || adjObj;
        var fCountry = normalizeCountryForMatch(fkCard.country || adjObj.country);
        if (!mCountry || !fCountry) return false;
        if (SharedDB.isHaBusho(masterCard) || mCountry === '覇' || SharedDB.isHaBusho(fkCard) || fCountry === '覇') return true;
        return mCountry === fCountry;
    }

    function extractAllAdjutantText(fkObj) {
        if (!fkObj || typeof fkObj !== 'object') return '';
        var fkCard = fkObj.card || fkObj;
        var parts = [
            fkObj.name, fkObj.label, fkObj.description, fkObj.skillName, fkObj.subSkill,
            fkCard.name, fkCard.label, fkCard.description, fkCard.skillName, fkCard.subSkill
        ];
        if (Array.isArray(fkObj.skills)) fkObj.skills.forEach(function(sk) { if (sk) parts.push(sk.name, sk.description); });
        if (Array.isArray(fkCard.skills)) fkCard.skills.forEach(function(sk) { if (sk) parts.push(sk.name, sk.description); });
        return parts.filter(Boolean).join(' ');
    }

    // 副将の種類が「護」かどうかを判定
    function isGoAdjutantCard(adjObj) {
        if (!adjObj || typeof adjObj !== 'object') return false;
        var c = adjObj.card || adjObj;

        var jobRaw = String(c.subgeneralJob || c.subgeneral_job || c.adjutantJob || c.job || adjObj.subgeneralJob || adjObj.job || '').trim();
        if (jobRaw) {
            if (jobRaw.indexOf('護') !== -1 || jobRaw.toLowerCase().indexOf('go') !== -1) return true;
            if (/[武鋭博]/.test(jobRaw) || /(?:bu|ei|haku)/i.test(jobRaw)) return false;
        }

        var atk = SharedDB.safeNum(c.baseAttack !== undefined ? c.baseAttack : c.attack, 0);
        var def = SharedDB.safeNum(c.baseDefense !== undefined ? c.baseDefense : c.defense, 0);
        var intel = SharedDB.safeNum(c.intelligence, 0);
        var spd = SharedDB.safeNum(c.speed, 0);

        if (def <= 0) return false;

        // ステータスポイント振り分け済みカード（攻撃振り・知力振り・速度振りは護ではない）
        if (atk >= 3000 || intel >= 80 || spd >= 50) {
            return (def >= 3000 && def >= atk);
        }
        if (def >= 3000) {
            return true;
        }

        // 未振り分けカードは初期防御力が初期攻撃力以上なら「護」
        return def >= atk;
    }

    // 錬鏡の種類とコピー率（スキル＆ステータス共通：帝錬鏡100%/天錬鏡85%/神錬鏡70%/大錬鏡60%）
    function getRenkyoMirrorInfo(fkObj) {
        if (!fkObj || typeof fkObj !== 'object') return null;
        var txt = extractAllAdjutantText(fkObj);
        if (txt.indexOf('帝錬鏡') !== -1) return { type: 'teiren', label: '帝錬鏡', rate: 100 };
        if (txt.indexOf('天錬鏡') !== -1) return { type: 'tenren', label: '天錬鏡', rate: 85 };
        if (txt.indexOf('神錬鏡') !== -1) return { type: 'shinren', label: '神錬鏡', rate: 70 };
        if (txt.indexOf('大錬鏡') !== -1) return { type: 'dairen', label: '大錬鏡', rate: 60 };
        if (txt.indexOf('錬鏡') !== -1) {
            var mRate = txt.match(/([0-9]+)[%％]の効果で/);
            var rVal = mRate ? parseFloat(mRate[1]) : 100;
            return { type: 'teiren', label: '錬鏡', rate: rVal };
        }
        return null;
    }

    function isMeikyoMirrorObj(fkObj, inf) {
        if (inf && (inf.type === 'meikyo' || String(inf.label || '').indexOf('明鏡') !== -1 || String(inf.label || '').indexOf('明鑑') !== -1)) return true;
        var txt = extractAllAdjutantText(fkObj);
        return txt.indexOf('明鏡') !== -1 || txt.indexOf('明鑑') !== -1;
    }

    function isAnyMirrorObj(fkObj, inf) {
        if (getRenkyoMirrorInfo(fkObj) || isMeikyoMirrorObj(fkObj, inf) || inf) return true;
        var txt = extractAllAdjutantText(fkObj);
        return txt.indexOf('鏡') !== -1 || txt.indexOf('鑑') !== -1;
    }

    function getMirrorInfoWithRenkyo(fkObj) {
        var rInfo = getRenkyoMirrorInfo(fkObj);
        if (rInfo) return rInfo;
        return SharedDB.getMirrorSkillInfo ? SharedDB.getMirrorSkillInfo(fkObj) : null;
    }

    function formatMirrorLabelWithCost(inf, effRate, isGo) {
        var prefix = isGo ? '[護]' : '';
        if (!inf) return prefix;
        if (inf.type === 'teiren' || inf.type === 'tenren' || inf.type === 'shinren' || inf.type === 'dairen') {
            return prefix + inf.label + ' ' + (Math.round(effRate * 10) / 10) + '%';
        }
        if (inf.type === 'meikyo' && Math.abs(effRate - SharedDB.safeNum(inf.rate, 80)) > 0.05) {
            return prefix + inf.label + '→' + (Math.round(effRate * 10) / 10) + '%';
        }
        return prefix + inf.label;
    }

    // 副将のスキルコピー率（%）を算出
    function resolveAdjutantCopyRate(masterCard, fkObj, inf) {
        if (!masterCard || !fkObj || !isAdjutantRarityAllowed(masterCard, fkObj)) return 0;
        var rInfo = getRenkyoMirrorInfo(fkObj);
        if (rInfo) {
            if (!isSameRarityForMirror(masterCard, fkObj) || !isSameCountryForMirror(masterCard, fkObj)) return 0;
            return SharedDB.safeNum(rInfo.rate, 100);
        }
        if (isMeikyoMirrorObj(fkObj, inf)) {
            if (!isSameRarityForMirror(masterCard, fkObj)) return 0;
            return SharedDB.safeNum(fkObj.copyRate, 0) > 0
                ? SharedDB.safeNum(fkObj.copyRate, 0)
                : (inf && SharedDB.safeNum(inf.rate, 0) > 0 ? SharedDB.safeNum(inf.rate, 0) : 80);
        }
        if (isAnyMirrorObj(fkObj, inf)) {
            if (!isSameRarityForMirror(masterCard, fkObj)) return 0;
            return SharedDB.safeNum(fkObj.copyRate, 0) > 0
                ? SharedDB.safeNum(fkObj.copyRate, 0)
                : (inf && SharedDB.safeNum(inf.rate, 0) > 0 ? SharedDB.safeNum(inf.rate, 0) : SharedDB.calcAdjutantEffectiveCopyRate(masterCard, fkObj, inf));
        }
        var sharedRate = SharedDB.calcAdjutantEffectiveCopyRate(masterCard, fkObj, inf);
        if (SharedDB.safeNum(sharedRate, 0) > 0) return SharedDB.safeNum(sharedRate, 0);
        return SharedDB.safeNum(fkObj && fkObj.copyRate, 0);
    }

    // 主将に付与される「防御ステータス加算率（0.0〜1.0）」を算出
    // ・副将の種類が「護」の場合のみ加算（SL60%/L50%/UR40%/SR30%/R20%/UC10%/C5%）
    // ・「護」の錬鏡で条件（同レア・同勢力）を満たす場合は、錬鏡倍率（帝錬鏡100%/天錬鏡85%/神錬鏡70%/大錬鏡60%）で加算
    function getAdjutantDefenseStatusRate(masterCard, fkObj) {
        if (!fkObj || !isGoAdjutantCard(fkObj)) return 0;
        var rarity = getEffectiveAdjutantRarity(fkObj);
        var baseRarityRate = getGoStatRarityRatio(rarity);

        var renkyo = getRenkyoMirrorInfo(fkObj);
        if (renkyo && masterCard && isSameRarityForMirror(masterCard, fkObj) && isSameCountryForMirror(masterCard, fkObj)) {
            return SharedDB.safeNum(renkyo.rate, 100) / 100;
        }
        return baseRarityRate;
    }

    // 副将1人から主将に加算される平均防御力（素防加算）を算出
    function calcAdjutantAvgDefBonus(masterCard, fkObj) {
        var rate = getAdjutantDefenseStatusRate(masterCard, fkObj);
        if (rate <= 0) return 0;
        var fkCard = fkObj.card || fkObj;
        var fkBaseDef = SharedDB.safeNum(fkCard.baseDefense !== undefined ? fkCard.baseDefense : fkCard.defense, 0);
        return Math.floor(fkBaseDef * rate);
    }

    function hasTeisenKeywordInText(txt) {
        if (!txt) return false;
        return txt.indexOf('帝仙鏡') !== -1 || txt.indexOf('仙鏡') !== -1 || txt.indexOf('コストが1') !== -1 || txt.indexOf('コストを1') !== -1;
    }

    function isTeisenAdjutantObject(fk) {
        if (!fk || typeof fk !== 'object') return false;
        var inf = SharedDB.getMirrorSkillInfo ? SharedDB.getMirrorSkillInfo(fk) : null;
        if (inf && (inf.type === 'senkyo' || inf.type === 'teisen' || inf.type === 'teisenkyo')) return true;
        return hasTeisenKeywordInText(extractAllAdjutantText(fk) + ' ' + (inf ? String(inf.label || '') : ''));
    }

    function isTeisenMirrorItem(m) {
        if (!m) return false;
        if (m.info && (m.info.type === 'senkyo' || m.info.type === 'teisen' || m.info.type === 'teisenkyo')) return true;
        return (m.card && isTeisenAdjutantObject(m.card)) || isTeisenAdjutantObject(m);
    }

    function cardHasEquippedTeisen(c) {
        if (!c) return false;
        if (c.hasTeisenkyo) return true;
        if (c.originalCost !== undefined && SharedDB.safeNum(c.originalCost, 0) > 1.0 + 1e-6 && SharedDB.safeNum(c.cost, 4.5) <= 1.0 + 1e-6) return true;
        if (Array.isArray(c.fukusho) && c.fukusho.some(isTeisenAdjutantObject)) return true;
        if (Array.isArray(c.skills)) {
            for (var i = 0; i < c.skills.length; i++) {
                var sk = c.skills[i];
                if (!sk) continue;
                var sn = String(sk.name || '');
                if ((sn.indexOf('副') === 0 || sn.indexOf('仙鏡') !== -1) && hasTeisenKeywordInText(sn + ' ' + String(sk.description || ''))) return true;
            }
        }
        return false;
    }

    function isDuelSkill(skill) {
        if (!skill || typeof skill !== 'object') return false;
        var name = String(skill.name || '').trim();
        var desc = String(skill.description || '').trim();
        return name.indexOf('ﾃﾞｭｴﾙ') !== -1 || name.indexOf('デュエル') !== -1 ||
               desc.indexOf('デュエルと一部イベントで発動') !== -1 ||
               desc.indexOf('デュエル専用') !== -1 || desc.indexOf('デュエルでのみ') !== -1;
    }

    function stripSecondaryDamageClauses(text) {
        if (!text) return '';
        return String(text)
            .replace(/確率[0-9\.]+[%％][^。]*?ダメージ(?:\([^)]*\)|（[^）]*）)?/g, ' ')
            .replace(/守備側の[^\s、。]*?(?:武将|兵士|兵科)[^\s、。]*/g, ' ');
    }

    function getMaxSkillLevel(card) {
        var maxLv = 0;
        var skills = (card && card.skills) || [];
        for (var i = 0; i < skills.length; i++) {
            if (!skills[i]) continue;
            var m = String(skills[i].name || '').match(/LV\s*([0-9]+)/i);
            if (m) {
                var lv = parseInt(m[1], 10);
                if (!isNaN(lv) && lv > maxLv) maxLv = lv;
            }
        }
        return maxLv;
    }

    function calcWeatherMultSafe(rawDesc, weatherObj) {
        var cleaned = String(rawDesc || '').replace(/[（）\(\)]/g, ' ');
        var clauses = cleaned.split(/[。\n\r]+|\s+(?=(?:晴天候|晴天|荒天|陰天|悪天候|雨天候|雨天|曇天候|曇天|雪天候|雪天|天候が|(?:[曇雨雪][、・\/／\s]+){1,2}[曇雨雪](?:天候|の時|時)|コスト|兵数|距離|武将|全武将|全兵))/);
        var isSun = (weatherObj === 'SUN');
        var isBad = (weatherObj === 'CLOUD' || weatherObj === 'RAIN' || weatherObj === 'SNOW');
        var bestMult = 1.0;

        for (var i = 0; i < clauses.length; i++) {
            var c = clauses[i].trim();
            if (!c || !/([0-9\.]+)\s*倍/.test(c)) continue;
            var matched = false;
            if (isSun && /(?:晴天候|晴天|晴の時|天候が晴)/.test(c)) matched = true;
            if (isBad && /(?:荒天|陰天|悪天候|(?:[曇雨雪][、・\/／\s]+){1,2}[曇雨雪])/.test(c)) matched = true;
            if (weatherObj === 'RAIN' && /(?:雨天候|雨天|雨の時|天候が雨)/.test(c)) matched = true;
            if (weatherObj === 'CLOUD' && /(?:曇天候|曇天|曇の時|天候が曇)/.test(c)) matched = true;
            if (weatherObj === 'SNOW' && /(?:雪天候|雪天|雪の時|天候が雪)/.test(c)) matched = true;
            if (!matched) continue;

            var hasTarget = (c.indexOf('防御') !== -1) || (c.indexOf('効果') !== -1) || (c.indexOf('威力') !== -1);
            var hasOtherStat = /(?:移動速度|移速|討伐ゲージ|経験値|資源|知力)/.test(c) || (c.indexOf('攻撃') !== -1 && c.indexOf('防御') === -1);
            if (hasOtherStat && !hasTarget) continue;

            var mMult = c.match(/(?:効果|威力|防御(?:力)?)[がはのを]?\s*([0-9\.]+)\s*倍/) ||
                        c.match(/(?:晴天候|晴天|荒天|陰天|悪天候|雨天候|雨天|曇天候|曇天|雪天候|雪天|(?:[曇雨雪][、・\/／\s]+){1,2}[曇雨雪])(?:天候)?[はの時に]?\s*([0-9\.]+)\s*倍/);
            if (mMult) {
                var val = parseFloat(mMult[1]);
                if (!isNaN(val) && val > 1.0) bestMult = Math.max(bestMult, val);
            }
        }
        return bestMult;
    }

    function floatVal(s) {
        var n = parseFloat(s);
        return isNaN(n) ? 0 : n;
    }

    function isAllBasesDefenseDesc(normDesc) {
        if (!normDesc) return false;
        if (normDesc.indexOf('同一デッキ') !== -1 ||
            normDesc.indexOf('セットした拠点') !== -1 ||
            normDesc.indexOf('この武将をセットした拠点') !== -1 ||
            normDesc.indexOf('所属拠点が同一') !== -1 ||
            normDesc.indexOf('自拠点所属武将') !== -1) {
            return false;
        }
        return /(?:自拠点の?全(?:ての)?(?:兵|武将)|全拠点|全ての拠点|すべての拠点)/.test(normDesc);
    }

    function isShuseiikiSkillText(name, rawDesc) {
        var full = String(name || '') + ' ' + String(rawDesc || '');
        return full.indexOf('守勢域') !== -1 || full.indexOf('19×19') !== -1 || full.indexOf('19x19') !== -1 || full.indexOf('範囲防御') !== -1;
    }

    function parseGenDefSkill(skill, weatherObj) {
        var empty = {
            gMult: 0, perSameCountryMult: 0, reqCountry: null, dmgReduce: 0,
            isPassive: false, isGuardDeck: false, isGeneralOnlyPassive: false,
            isGeneralOnlySkill: false, isShuseiiki: false,
            mustBeSameBase: true, isDefSkill: false, isManualNaisei: false
        };
        if (!skill || typeof skill !== 'object') return empty;
        var name = String(skill.name || '').trim();
        var rawDesc = String(skill.description || '').trim();
        if (name.indexOf('覚:') === 0 || name.indexOf('副覚:') === 0 || name.indexOf('覚醒') !== -1) return empty;
        if (isDuelSkill(skill)) return empty;

        var cacheKey = name + '\x01' + rawDesc + '\x01' + weatherObj;
        if (skillCache[cacheKey]) return skillCache[cacheKey];

        var normDesc = rawDesc.replace(/(\d),(\d{3})/g, '$1$2');
        var cleanDesc = stripSecondaryDamageClauses(normDesc);
        var full = (normDesc + ' ' + name).trim();
        var res = Object.assign({}, empty);
        if (!full) { skillCache[cacheKey] = res; return res; }

        var hasExplicitManual = /(?:スキル使用中|スキル発動時|発動すると|一定時間|勅令|襲令|斗魂令|号令|戦陣|極意)/.test(normDesc) &&
                                normDesc.indexOf('自動で発動') === -1 && normDesc.indexOf('自動発動') === -1;
        if (!hasExplicitManual && (
            normDesc.indexOf('自動で発動') !== -1 ||
            normDesc.indexOf('自動発動') !== -1 ||
            normDesc.indexOf('全滅時も発動') !== -1 ||
            normDesc.indexOf('パッシブ') !== -1
        )) {
            res.isPassive = true;
        }
        if (normDesc.indexOf('警護デッキ') !== -1 || name.indexOf('警悟') !== -1 || normDesc.indexOf('警悟') !== -1) {
            res.isGuardDeck = true;
            if (normDesc.indexOf('自動で発動') !== -1 || normDesc.indexOf('自動発動') !== -1 || normDesc.indexOf('パッシブ') !== -1) {
                res.isPassive = true;
            }
        }

        if (isShuseiikiSkillText(name, normDesc)) {
            res.isShuseiiki = true;
        }

        res.mustBeSameBase = !isAllBasesDefenseDesc(normDesc);

        if (name.indexOf('防:') === 0 || name.indexOf('副防:') === 0 || name.indexOf('攻防:') === 0 || name.indexOf('副攻防:') === 0 || name.indexOf('変:') === 0 || name.indexOf('副変:') === 0) {
            res.isDefSkill = true;
        } else if (cleanDesc.indexOf('防御力') !== -1 || cleanDesc.indexOf('受けるダメージを') !== -1) {
            res.isDefSkill = true;
        }
        if (!res.isDefSkill) { skillCache[cacheKey] = res; return res; }

        if (cleanDesc.indexOf('武将を除く') !== -1) {
            res.isDefSkill = false;
            skillCache[cacheKey] = res;
            return res;
        }

        var hasAllTroopsTarget = ['全兵士', '全ての兵士', 'すべての兵士', '全軍', '全兵科', '全拠点', '全兵'].some(function(w) { return cleanDesc.indexOf(w) !== -1; });
        var hasAnyTroopMention = hasAllTroopsTarget || ['兵士', '歩兵', '槍兵', '弓兵', '騎兵', '剣兵', '斧兵', '戦斧兵', '双兵', '双剣兵', '錘兵', '大錘兵', '鋭兵', '天兵', '兵器'].some(function(w) { return cleanDesc.indexOf(w) !== -1; });
        var hasGeneralTarget = cleanDesc.indexOf('武将') !== -1;
        if (!hasAllTroopsTarget && !hasGeneralTarget) {
            res.isDefSkill = false;
            skillCache[cacheKey] = res;
            return res;
        }

        if (hasGeneralTarget && !hasAnyTroopMention) {
            res.isGeneralOnlySkill = true;
            if (res.isPassive) {
                res.isGeneralOnlyPassive = true;
            }
        }

        var wMult = calcWeatherMultSafe(cleanDesc, weatherObj);

        var mSameC = cleanDesc.match(/同一勢力\((魏|呉|蜀|他)\)の武将1枚につき([0-9\.]+)[%％]/);
        if (mSameC) {
            res.reqCountry = mSameC[1];
            res.perSameCountryMult = parseFloat(mSameC[2]) * wMult;
            res.mustBeSameBase = true;
            res.isManualNaisei = !res.isPassive;
            skillCache[cacheKey] = res;
            return res;
        }

        if (!res.isPassive) res.isManualNaisei = true;

        var mRed = cleanDesc.match(/受けるダメージを([0-9\.]+)[%％]軽減/);
        if (mRed) res.dmgReduce = parseFloat(mRed[1]);

        var tVal = 0, gVal = 0;
        var mSepTr = cleanDesc.match(/(?:全兵士|全ての兵士|すべての兵士|兵士|全軍|全兵科|全拠点|全兵)[^\n。]*?防御(?:力)?(?:全て)?[がをのは]?\s*([0-9\.]+)[%％]/);
        var mSepGen = cleanDesc.match(/(?:所属拠点が同一の武将|自拠点所属武将|全武将|[^\s、。・]*?科武将|武将)[^\n。]*?防御(?:力)?(?:全て)?[がをのは]?\s*([0-9\.]+)[%％]/);
        var mBoth = cleanDesc.match(/(?:全兵士|全ての兵士|すべての兵士|兵士|全軍|全兵科|全拠点|全兵)[、，・,\/\s]+(?:[^\s、。]+科)?武将.*?防御(?:力)?(?:全て)?[がをのは]?\s*([0-9\.]+)[%％]\s*(?:上昇|増加|増)/);

        if (mBoth) {
            gVal = floatVal(mBoth[1]);
        } else {
            if (hasAllTroopsTarget && mSepTr) tVal = floatVal(mSepTr[1]);
            if (hasGeneralTarget && mSepGen) gVal = floatVal(mSepGen[1]);
            if (tVal <= 0 && gVal <= 0) {
                var mAny = cleanDesc.match(/防御(?:力)?(?:全て)?[がをのは]?\s*([0-9\.]+)[%％]\s*(?:上昇|増加|増)/);
                if (mAny) gVal = floatVal(mAny[1]);
            }
        }

        var effVal = Math.max(tVal, gVal);

        var mExtra = cleanDesc.match(/更に(?:(?:攻撃(?:力)?[と・、,\/])?防御(?:力)?(?:[と・、,\/](?:攻撃(?:力)?|移動速度|移速))*\s*[がをのは]?)?\s*([0-9\.]+)[%％]/);
        if (mExtra && effVal > 0) {
            var extraV = floatVal(mExtra[1]);
            var okWeather = true;
            if ((cleanDesc.indexOf('晴天候') !== -1 || cleanDesc.indexOf('晴天') !== -1) && weatherObj !== 'SUN') okWeather = false;
            if ((cleanDesc.indexOf('曇') !== -1 || cleanDesc.indexOf('雨') !== -1 || cleanDesc.indexOf('雪') !== -1 || cleanDesc.indexOf('荒天') !== -1 || cleanDesc.indexOf('陰天') !== -1 || cleanDesc.indexOf('悪天候') !== -1) && ['CLOUD', 'RAIN', 'SNOW'].indexOf(weatherObj) === -1) okWeather = false;
            if (okWeather) effVal += extraV;
        }

        res.gMult = effVal * wMult;
        skillCache[cacheKey] = res;
        return res;
    }

    // =========================================================================
    // 一般武将を副将にセットした時の第1スキル評価
    // 1. 内政官枠主将(masterRole === 'active')には、パッシブだけでなく手動防御内政スキル（無縫郭・聖郭・聖壁等）も同時発動可能として採用
    // 2. 副将時は覚醒無効（覚:）のため、覚醒対象スキルなら覚醒倍率（3〜4倍）で割り戻す
    // 3. 一般副将自身のスキル効果（自身のコスト基準値）にレアリティ別発動倍率（SL80%/L70%/UR60%/SR50%/R40%）を適用
    // =========================================================================
    function buildGeneralAdjutantCand(gCard, masterRole, weatherObj, isExactDefendedBaseSlot) {
        if (!gCard || SharedDB.isHaBusho(gCard) || SharedDB.isMirrorCard(gCard.name)) return null;
        var skills = gCard.skills || [];
        if (skills.length === 0 || !skills[0]) return null;
        var s0 = skills[0];
        var sName = String(s0.name || '').trim();
        if (!sName || sName.indexOf('覚:') === 0 || sName.indexOf('副覚:') === 0 || isDuelSkill(s0)) return null;
        if (sName.indexOf('攻:') === 0 || sName.indexOf('副攻:') === 0) return null;

        var isGo = isGoAdjutantCard(gCard);
        var gBaseDef = SharedDB.safeNum(gCard.baseDefense !== undefined ? gCard.baseDefense : gCard.defense, 0);
        var goStatBonus = isGo ? Math.floor(gBaseDef * getGoStatRarityRatio(gCard.rarity)) : 0;

        var adjRatio = getGeneralAdjutantRarityRatio(gCard.rarity);
        var p0 = parseGenDefSkill(s0, weatherObj);
        var hasValidSkill = false;

        if (p0.isDefSkill && p0.gMult > 0 && (isExactDefendedBaseSlot || !p0.mustBeSameBase)) {
            if (masterRole === 'active') {
                // 内政官枠の主将には、パッシブスキルまたは手動防御内政スキル（防:/変:）が有効
                if (p0.isPassive || (p0.isManualNaisei && sName.indexOf('攻防:') !== 0 && sName.indexOf('副攻防:') !== 0)) {
                    hasValidSkill = true;
                }
            } else if (masterRole === 'guard') {
                if (p0.isPassive && (p0.isGuardDeck || p0.isGeneralOnlyPassive)) {
                    hasValidSkill = true;
                }
            } else {
                if (p0.isPassive) {
                    hasValidSkill = true;
                }
            }
        }

        var gVal = 0;
        if (hasValidSkill) {
            var rawGVal = SharedDB.safeNum(p0.gMult, 0);
            var awakeInfo = SharedDB.getAwakeningInfo(gCard);
            if (awakeInfo.hasAwakening && awakeInfo.isFirstSkillTarget && awakeInfo.multiplier > 1.0) {
                rawGVal = rawGVal / awakeInfo.multiplier;
            }
            // 一般副将自身のスキルは副将自身のコスト値（説明文記載値）× レアリティ発動倍率
            gVal = rawGVal * adjRatio;
        }

        if (gVal <= 0 && goStatBonus <= 0) return null;

        var cleanSName = sName.replace(/^(?:攻防|攻|防|変|副攻|副防|副変):/, '').replace(/LV[0-9]+$/i, '');
        var pctTag = Math.round(adjRatio * 100) + '%';
        var badge = (isGo ? '[護]' : '') + '[副' + pctTag + ']' + cleanSName + (gVal > 0 ? (' 将防+' + SharedDB.formatBuffNum(gVal) + '%') : '') + (goStatBonus > 0 ? (' 防+' + goStatBonus.toLocaleString()) : '');

        return {
            card: gCard,
            uniqueId: gCard.uniqueId,
            cardNo: getNormalizedBushoNo(gCard) || gCard.cardNo,
            name: gCard.name || '副将',
            imageSrc: gCard.imageSrc || '',
            rarity: String(gCard.rarity || 'R').toUpperCase(),
            cost: SharedDB.safeNum(gCard.cost, 0),
            baseDefense: gBaseDef,
            baseDefenseDetails: gCard.baseDefenseDetails || gCard.defenseDetails || null,
            genGMult: gVal,
            defBonus: goStatBonus,
            isGoAdjutant: isGo,
            isGeneralOnlySkill: hasValidSkill ? p0.isGeneralOnlySkill : false,
            isShuseiiki: hasValidSkill ? p0.isShuseiiki : false,
            label: badge,
            isGeneralSkill: true,
            genStats: { defG: gVal, defBonus: goStatBonus, isGenOnly: hasValidSkill ? p0.isGeneralOnlySkill : false, isShuseiiki: hasValidSkill ? p0.isShuseiiki : false }
        };
    }

    function evaluateCardGenDef(card, weatherObj, excludeSubSkills) {
        var empty = {
            gMult: 0, passiveGMult: 0, passiveGenOnlyGMult: 0, passiveTroopSharedGMult: 0,
            passivePerCountryMult: 0, passiveDmgReduce: 0,
            guardEligibleGMult: 0, guardEligiblePerCountryMult: 0, guardEligibleDmgReduce: 0,
            activeGMult: 0, activeGenOnlyGMult: 0, activeTroopSharedGMult: 0,
            activePerCountryMult: 0, activeDmgReduce: 0,
            firstGMult: 0, firstIsGenOnly: false,
            perSameCountryMult: 0, reqCountry: null, dmgReduce: 0,
            isManualNaisei: false, hasManualNaisei: false, isPassive: false,
            isGuard: false, isGeneralOnlyPassive: false, isGeneralOnlySkill: false,
            hasShuseiiki: false, mustBeSameBase: true
        };
        var skills = (card && card.skills) || [];
        if (skills.length === 0) return empty;

        var firstSkill = skills[0];
        var p0 = parseGenDefSkill(firstSkill, weatherObj);
        var hasShuseiiki = Boolean(p0.isShuseiiki);

        if (!excludeSubSkills && Array.isArray(card.fukusho)) {
            card.fukusho.forEach(function(fk) {
                if (fk && Array.isArray(fk.skills)) {
                    fk.skills.forEach(function(fsk) {
                        if (fsk && isShuseiikiSkillText(fsk.name, fsk.description)) hasShuseiiki = true;
                    });
                }
            });
        }

        if (!p0.isDefSkill && !hasShuseiiki) return empty;

        var passiveGMult = 0, passiveGenOnlyGMult = 0, passiveTroopSharedGMult = 0;
        var passivePerCountry = 0, reqCountry = p0.reqCountry, passiveDmgReduce = 0;
        var guardEligibleGMult = 0, guardEligiblePerCountry = 0, guardEligibleDmgReduce = 0;
        var activeMirrorGMult = 0, activeMirrorGenOnlyGMult = 0, activeMirrorTroopSharedGMult = 0, activeMirrorPerCountry = 0;
        var activeCandidates = [];
        var isGuardCard = p0.isGuardDeck;
        var isGenOnlyPassiveCard = p0.isGeneralOnlyPassive;
        var isGenOnlySkillCard = p0.isGeneralOnlySkill;
        var mustBeSameBaseCard = Boolean(p0.mustBeSameBase);
        var hasAnyPassive = false;
        var isHa = SharedDB.isHaBusho(card);
        var shouldStripAdjSkills = Boolean(excludeSubSkills || (Array.isArray(card.fukusho) && card.fukusho.length > 0));
        var kMultSelf = SharedDB.getKakuseiMultiplier(card);

        for (var idx = 0; idx < skills.length; idx++) {
            var s = skills[idx];
            if (!s || typeof s !== 'object') continue;
            var sName = String(s.name || '').trim();
            if (sName.indexOf('覚:') === 0 || sName.indexOf('副覚:') === 0 || sName.indexOf('覚醒') !== -1 || isDuelSkill(s)) continue;

            var isFromAdj = (sName.indexOf('副:') === 0 || sName.indexOf('副変:') === 0 || sName.indexOf('副攻:') === 0 || sName.indexOf('副防:') === 0 || sName.indexOf('副ﾃﾞｭｴﾙ:') === 0);
            if (shouldStripAdjSkills && !isHa && isFromAdj) continue;

            var parsed = parseGenDefSkill(s, weatherObj);
            if (parsed.isShuseiiki) hasShuseiiki = true;

            var isSelfMirror = (idx > 0) && !isFromAdj && (
                sName.indexOf('変:') === 0 || sName.indexOf('主将の') !== -1 || sName.indexOf('明鑑') !== -1 ||
                sName.indexOf('王春の') !== -1 || (sName.indexOf('鏡') !== -1 && sName.indexOf('副将') === -1) ||
                (sName.indexOf('鑑') !== -1 && sName.indexOf('副将') === -1) || (isHa && sName.indexOf('副変:') === 0)
            );

            if (isSelfMirror) {
                var mirG = 0, mirPerC = 0;
                if (parsed.gMult <= 0 && parsed.perSameCountryMult <= 0 && (p0.gMult > 0 || p0.perSameCountryMult > 0)) {
                    var rate = SharedDB.getMasterMirrorCopyRate(s);
                    mirG = (p0.gMult / kMultSelf) * rate;
                    mirPerC = (p0.perSameCountryMult / kMultSelf) * rate;
                } else {
                    mirG = parsed.gMult;
                    mirPerC = parsed.perSameCountryMult;
                }
                if (p0.isPassive) {
                    hasAnyPassive = true;
                    passiveGMult += mirG;
                    if (p0.isGeneralOnlySkill) passiveGenOnlyGMult += mirG;
                    else passiveTroopSharedGMult += mirG;
                    passivePerCountry += mirPerC;
                    if (p0.isGuardDeck || p0.isGeneralOnlyPassive) {
                        guardEligibleGMult += mirG;
                        guardEligiblePerCountry += mirPerC;
                    }
                } else {
                    activeMirrorGMult += mirG;
                    if (p0.isGeneralOnlySkill) activeMirrorGenOnlyGMult += mirG;
                    else activeMirrorTroopSharedGMult += mirG;
                    activeMirrorPerCountry += mirPerC;
                }
                if (p0.mustBeSameBase || parsed.mustBeSameBase) mustBeSameBaseCard = true;
                continue;
            }

            if (parsed.gMult > 0 || parsed.perSameCountryMult > 0 || parsed.dmgReduce > 0) {
                if (parsed.isGuardDeck) isGuardCard = true;
                if (parsed.isGeneralOnlyPassive) isGenOnlyPassiveCard = true;
                if (parsed.isGeneralOnlySkill) isGenOnlySkillCard = true;
                if (parsed.reqCountry) reqCountry = parsed.reqCountry;
                if (parsed.isPassive || isFromAdj) {
                    if (!isFromAdj || parsed.isPassive) {
                        hasAnyPassive = true;
                        passiveGMult += parsed.gMult;
                        if (parsed.isGeneralOnlySkill) passiveGenOnlyGMult += parsed.gMult;
                        else passiveTroopSharedGMult += parsed.gMult;
                        passivePerCountry += parsed.perSameCountryMult;
                        passiveDmgReduce += parsed.dmgReduce;
                        if (parsed.isGuardDeck || parsed.isGeneralOnlyPassive) {
                            guardEligibleGMult += parsed.gMult;
                            guardEligiblePerCountry += parsed.perSameCountryMult;
                            guardEligibleDmgReduce += parsed.dmgReduce;
                        }
                        if (parsed.mustBeSameBase) mustBeSameBaseCard = true;
                    }
                } else {
                    activeCandidates.push(parsed);
                }
            }
        }

        var activeGMult = 0, activeGenOnlyGMult = 0, activeTroopSharedGMult = 0, activePerCountry = 0, activeDmgReduce = 0;
        var hasManualNaisei = false;

        if (activeCandidates.length > 0) {
            hasManualNaisei = true;
            if (isHa) {
                activeCandidates.forEach(function(ac) {
                    activeGMult += ac.gMult;
                    if (ac.isGeneralOnlySkill) activeGenOnlyGMult += ac.gMult;
                    else activeTroopSharedGMult += ac.gMult;
                    activePerCountry += ac.perSameCountryMult;
                    activeDmgReduce += ac.dmgReduce;
                    if (ac.mustBeSameBase) mustBeSameBaseCard = true;
                });
            } else {
                activeCandidates.sort(function(a, b) {
                    var wA = a.isGeneralOnlySkill ? 1.5 : 1.0;
                    var wB = b.isGeneralOnlySkill ? 1.5 : 1.0;
                    return (b.gMult * 100 * wB + b.perSameCountryMult * 500 + b.dmgReduce * 1000) -
                           (a.gMult * 100 * wA + a.perSameCountryMult * 500 + a.dmgReduce * 1000);
                });
                var topAc = activeCandidates[0];
                activeGMult = topAc.gMult;
                if (topAc.isGeneralOnlySkill) activeGenOnlyGMult = topAc.gMult;
                else activeTroopSharedGMult = topAc.gMult;
                activePerCountry = topAc.perSameCountryMult;
                activeDmgReduce = topAc.dmgReduce;
                if (topAc.mustBeSameBase) mustBeSameBaseCard = true;
            }
        }

        activeGMult += activeMirrorGMult;
        activeGenOnlyGMult += activeMirrorGenOnlyGMult;
        activeTroopSharedGMult += activeMirrorTroopSharedGMult;
        activePerCountry += activeMirrorPerCountry;

        var gMultTotal = passiveGMult + activeGMult;
        var perCountryTotal = passivePerCountry + activePerCountry;
        var dmgReduceTotal = passiveDmgReduce + activeDmgReduce;
        if (gMultTotal <= 0 && perCountryTotal <= 0 && dmgReduceTotal <= 0 && !hasShuseiiki) return empty;

        return {
            gMult: gMultTotal,
            passiveGMult: passiveGMult,
            passiveGenOnlyGMult: passiveGenOnlyGMult,
            passiveTroopSharedGMult: passiveTroopSharedGMult,
            passivePerCountryMult: passivePerCountry,
            passiveDmgReduce: passiveDmgReduce,
            guardEligibleGMult: guardEligibleGMult,
            guardEligiblePerCountryMult: guardEligiblePerCountry,
            guardEligibleDmgReduce: guardEligibleDmgReduce,
            activeGMult: activeGMult,
            activeGenOnlyGMult: activeGenOnlyGMult,
            activeTroopSharedGMult: activeTroopSharedGMult,
            activePerCountryMult: activePerCountry,
            activeDmgReduce: activeDmgReduce,
            firstGMult: p0.gMult > 0 ? p0.gMult : activeGMult,
            firstIsGenOnly: p0.gMult > 0 ? Boolean(p0.isGeneralOnlySkill) : (activeGenOnlyGMult > 0),
            perSameCountryMult: perCountryTotal,
            reqCountry: reqCountry,
            dmgReduce: dmgReduceTotal,
            isManualNaisei: hasManualNaisei && !hasAnyPassive,
            hasManualNaisei: hasManualNaisei,
            isPassive: hasAnyPassive,
            isGuard: isGuardCard,
            isGeneralOnlyPassive: isGenOnlyPassiveCard,
            isGeneralOnlySkill: isGenOnlySkillCard,
            hasShuseiiki: hasShuseiiki,
            mustBeSameBase: mustBeSameBaseCard
        };
    }

    function getBestWeatherForCard(card, excludeSubSkills) {
        var weathers = ['SUN', 'CLOUD', 'RAIN', 'SNOW'];
        var bestW = 'SUN', maxEval = null, maxScore = -1;
        for (var i = 0; i < weathers.length; i++) {
            var ev = evaluateCardGenDef(card, weathers[i], excludeSubSkills);
            var sc = ev.gMult * 100 + ev.perSameCountryMult * 500 + ev.dmgReduce * 1000 + (ev.hasShuseiiki ? 100000 : 0);
            if (sc > maxScore) { maxScore = sc; maxEval = ev; bestW = weathers[i]; }
        }
        return { bestWeather: bestW, eval: maxEval };
    }

    function getMasterCopyUnitValue(masterCard, item) {
        var firstG = SharedDB.safeNum(item && item.firstGMult, 0);
        var rawG = SharedDB.safeNum(item && item.rawGMult, 0);
        var baseVal = firstG > 0 ? firstG : rawG;
        if (baseVal <= 0) return 0;
        var awakeInfo = SharedDB.getAwakeningInfo ? SharedDB.getAwakeningInfo(masterCard) : null;
        if (awakeInfo && awakeInfo.hasAwakening && awakeInfo.isFirstSkillTarget && awakeInfo.multiplier > 1.0 && firstG > 0) {
            return firstG / awakeInfo.multiplier;
        }
        return baseVal;
    }

    function canPlaceAdjutantOnMaster(masterCurrentCost, usedAdjCost, maxAdjCost, fkCost) {
        var cFk = SharedDB.safeNum(fkCost, 0);
        var cMaster = SharedDB.safeNum(masterCurrentCost, 4.5);
        var cUsed = SharedDB.safeNum(usedAdjCost, 0);
        var cMax = SharedDB.safeNum(maxAdjCost, cMaster);
        return (cFk <= cMaster + 1e-6) && (cUsed + cFk <= cMax + 1e-6);
    }

    // 19×19マス防衛力最大化基準で主将への最適副将（最大2枠）を選出
    // ・守勢域武将（isShuseiikiMaster=true）の場合：
    //   限界突破加算される「護」ステータス(defBonus) × (1 + refMult19/100) ＋ スキルコピー加算 × refBaseDef19 / 100 で評価！
    //   → 守勢域武将に「護」の錬鏡（帝錬鏡100%/天錬鏡85%/神錬鏡70%/大錬鏡60%）が最優先で割り当てられる！
    function selectBestAdjutantsForMaster(master, currentAssigned, usedCost, availableMirrors, validGenCands, usedMirrorIds, usedMirrorNos, refBaseDef19, refMult19) {
        var mCard = master.card;
        var mRarity = String(mCard.rarity || 'SL').toUpperCase();
        var remainingSlots = Math.max(0, (mRarity === 'SL' ? 2 : 1) - currentAssigned.length);
        if (remainingSlots <= 0) return [];

        var masterCurrentCost = SharedDB.safeNum(master.currentMasterCost !== undefined ? master.currentMasterCost : mCard.cost, 4.5);
        var maxAdjCost = SharedDB.safeNum(master.maxCost, masterCurrentCost);
        var candList = [];
        var seenCandNosInPool = new Set();

        var multFactor19 = 1 + SharedDB.safeNum(refMult19, 15000) / 100;
        var baseDefUnit19 = Math.max(1000, SharedDB.safeNum(refBaseDef19, 200000)) / 100;
        var isShuseiikiMaster = Boolean(master.isShuseiikiMaster);
        var skillContributesTo19 = Boolean(master.firstIsGenOnly || master.isSameBaseAsDefended);

        for (var i = 0; i < availableMirrors.length; i++) {
            var m = availableMirrors[i];
            if (!m || !isAdjutantRarityAllowed(mCard, m) || !isAdjutantAllowedByNameAndNo(mCard, currentAssigned, m)) continue;
            var mId = String(m.uniqueId || '');
            var mNo = getNormalizedBushoNo(m);
            if ((mId && usedMirrorIds.has(mId)) || (mNo && usedMirrorNos.has(mNo)) || (mNo && seenCandNosInPool.has(mNo))) continue;
            if (mNo) seenCandNosInPool.add(mNo);

            var fkCost = SharedDB.safeNum((m.card && m.card.cost) !== undefined ? m.card.cost : m.cost, 0);
            if (!canPlaceAdjutantOnMaster(masterCurrentCost, usedCost, maxAdjCost, fkCost)) continue;

            var isGo = isGoAdjutantCard(m);
            var ratePct = resolveAdjutantCopyRate(mCard, m, m.info);
            var addG = SharedDB.safeNum(master.baseCopyGVal, 0) * (ratePct / 100);
            var defB = calcAdjutantAvgDefBonus(mCard, m);

            // 19×19マスへの実際の総防御力増加量でスコアリング
            var statGain19 = isShuseiikiMaster ? (defB * multFactor19) : (defB * 0.05);
            var skillGain19 = skillContributesTo19 ? (addG * baseDefUnit19) : (addG * baseDefUnit19 * 0.05);
            var score = statGain19 + skillGain19;
            if (score <= 0) continue;

            candList.push({
                item: Object.assign({}, m, {
                    cardNo: mNo || String(m.cardNo || ''),
                    copyRate: ratePct,
                    defBonus: defB,
                    isGoAdjutant: isGo,
                    label: ratePct > 0
                        ? (formatMirrorLabelWithCost(m.info || getMirrorInfoWithRenkyo(m), ratePct) + (defB > 0 ? (' 防+' + defB.toLocaleString()) : ''))
                        : ((isGo ? '[護]' : '') + (m.label || '鏡') + (defB > 0 ? (' 防+' + defB.toLocaleString()) : ' (0%)'))
                }),
                cost: fkCost,
                score: score
            });
        }

        for (var j = 0; j < validGenCands.length; j++) {
            var gc = validGenCands[j];
            if (!gc || !isAdjutantRarityAllowed(mCard, gc) || !isAdjutantAllowedByNameAndNo(mCard, currentAssigned, gc)) continue;
            var gId = String(gc.uniqueId || '');
            var gNo = getNormalizedBushoNo(gc);
            if ((gId && usedMirrorIds.has(gId)) || (gNo && usedMirrorNos.has(gNo)) || (gNo && seenCandNosInPool.has(gNo))) continue;
            if (gNo) seenCandNosInPool.add(gNo);

            var gCost = SharedDB.safeNum((gc.card && gc.card.cost) !== undefined ? gc.card.cost : gc.cost, 0);
            if (!canPlaceAdjutantOnMaster(masterCurrentCost, usedCost, maxAdjCost, gCost)) continue;

            var gG = SharedDB.safeNum(gc.genStats && gc.genStats.defG, SharedDB.safeNum(gc.genGMult, 0));
            var gDefB = SharedDB.safeNum(gc.defBonus, 0);
            var gcSkill19 = (gc.isGeneralOnlySkill || master.isSameBaseAsDefended) ? (gG * baseDefUnit19) : (gG * baseDefUnit19 * 0.05);
            var gcStat19 = isShuseiikiMaster ? (gDefB * multFactor19) : (gDefB * 0.05);
            var shuseiBonus = (gc.isShuseiiki && master.isSameBaseAsDefended) ? 500000000 : 0;
            var gScore = shuseiBonus + gcStat19 + gcSkill19;
            if (gScore <= 0) continue;

            candList.push({ item: Object.assign({}, gc, { cardNo: gNo || String(gc.cardNo || ''), isGeneralSkill: true }), cost: gCost, score: gScore });
        }

        var bestCombo = [], bestScore = 0;
        function hasConflict(chosenEntries, candEntry) {
            for (var ci = 0; ci < chosenEntries.length; ci++) {
                var ex = chosenEntries[ci].item, nx = candEntry.item;
                if (getExactBushoName(ex) && getExactBushoName(ex) === getExactBushoName(nx)) return true;
                if (getNormalizedBushoNo(ex) && getNormalizedBushoNo(ex) === getNormalizedBushoNo(nx)) return true;
            }
            return false;
        }
        function searchCombo(idx, cnt, cSum, sSum, arr) {
            if (sSum > bestScore + 1e-6) { bestScore = sSum; bestCombo = arr.slice(); }
            if (cnt >= remainingSlots || idx >= candList.length) return;
            for (var k = idx; k < candList.length; k++) {
                var cnd = candList[k];
                if (usedCost + cSum + cnd.cost > maxAdjCost + 1e-6 || hasConflict(arr, cnd)) continue;
                arr.push(cnd);
                searchCombo(k + 1, cnt + 1, cSum + cnd.cost, sSum + cnd.score, arr);
                arr.pop();
            }
        }
        searchCombo(0, 0, 0, 0, []);
        return bestCombo.map(function(e) { return e.item; });
    }

    function countMatchingCountryCards(deckItems, reqCountry) {
        if (!reqCountry || !Array.isArray(deckItems)) return 0;
        var reqNorm = normalizeCountryForMatch(reqCountry), cnt = 0;
        deckItems.forEach(function(it) {
            var c = it && it.card;
            if (!c) return;
            var cC = normalizeCountryForMatch(c.country);
            if (SharedDB.isHaBusho(c) || cC === '覇' || cC === reqNorm) cnt++;
        });
        return cnt;
    }

    function solveDeckKnapsackWithNaiseiLimits(costLimit, maxNaiseiSlots, maxBoundNaiseiSlots, candidates) {
        var maxW = Math.max(0, Math.round(costLimit * 2));
        var maxN = Math.max(0, maxNaiseiSlots);
        var maxB = Math.max(0, maxBoundNaiseiSlots);
        var NEG = -1e18;
        var dp = new Array(maxW + 1), pick = new Array(maxW + 1);
        for (var w = 0; w <= maxW; w++) {
            dp[w] = new Array(maxN + 1); pick[w] = new Array(maxN + 1);
            for (var n = 0; n <= maxN; n++) {
                dp[w][n] = new Array(maxB + 1); pick[w][n] = new Array(maxB + 1);
                for (var b = 0; b <= maxB; b++) { dp[w][n][b] = NEG; pick[w][n][b] = []; }
            }
        }
        dp[0][0][0] = 0;

        for (var i = 0; i < candidates.length; i++) {
            var it = candidates[i];
            var iw = Math.round(SharedDB.safeNum(it.effectiveCost, 0) * 2);
            if (iw <= 0 || iw > maxW) continue;
            var dn = it.isManualNaisei ? 1 : 0;
            var db = (it.isManualNaisei && it.isBound) ? 1 : 0;
            if (dn > maxN || db > maxB) continue;
            for (var c = maxW; c >= iw; c--) {
                for (var n = maxN; n >= dn; n--) {
                    for (var b = maxB; b >= db; b--) {
                        var prev = dp[c - iw][n - dn][b - db];
                        if (prev > NEG / 2) {
                            var candVal = prev + SharedDB.safeNum(it.gScore, 0);
                            if (candVal > dp[c][n][b]) {
                                dp[c][n][b] = candVal;
                                pick[c][n][b] = pick[c - iw][n - dn][b - db].concat([it]);
                            }
                        }
                    }
                }
            }
        }
        var bestVal = -1, bestPicked = [];
        for (var c2 = 0; c2 <= maxW; c2++) {
            for (var n2 = 0; n2 <= maxN; n2++) {
                for (var b2 = 0; b2 <= maxB; b2++) {
                    if (dp[c2][n2][b2] > bestVal) { bestVal = dp[c2][n2][b2]; bestPicked = pick[c2][n2][b2]; }
                }
            }
        }
        return bestPicked;
    }

    function computeGenDef7(finalGenMult, defenderBaseDefSum, elevationMult, buff10Mult, defenderBaseDef7Map) {
        var genMultFactor = (1 + SharedDB.safeNum(finalGenMult, 0) / 100) * SharedDB.safeNum(elevationMult, 1.0) * SharedDB.safeNum(buff10Mult, 1.0);
        var avgGenDef = Math.floor(SharedDB.safeNum(defenderBaseDefSum, 0) * genMultFactor);
        var def7List = [];
        for (var ci = 0; ci < DEF_COLUMNS.length; ci++) {
            var col = DEF_COLUMNS[ci];
            var colBase = (defenderBaseDef7Map && defenderBaseDef7Map[col] !== undefined)
                ? SharedDB.safeNum(defenderBaseDef7Map[col], 0)
                : SharedDB.safeNum(defenderBaseDefSum, 0);
            def7List.push({
                key: col,
                label: col + '防御力',
                baseDefense: colBase,
                totalDefense: Math.floor(colBase * genMultFactor)
            });
        }
        return { avgGenDef: avgGenDef, def7List: def7List };
    }

    function fastUpdateMultiplier() {
        if (!currentSetup) { run(false); return; }
        var buff10Mult = isDefBuff10 ? 1.1 : 1.0;
        var elevationMult = (defElevation === 'HIGHLAND') ? 1.2 : 1.0;
        var elGo = document.getElementById('optGenDefGoBuff');
        var goBuff = isDefGoEnabled ? SharedDB.safeNum(elGo && elGo.value, defGoBuffValue) : 0;

        currentSetup.buff10Multiplier = buff10Mult;
        currentSetup.elevation = defElevation;
        currentSetup.elevationMultiplier = elevationMult;
        currentSetup.goBuff = goBuff;
        currentSetup.finalGenMult = currentSetup.pureGenMult + goBuff;
        currentSetup.finalShuseiikiMult = currentSetup.pureShuseiikiMult + goBuff;

        var res7 = computeGenDef7(currentSetup.finalGenMult, currentSetup.totalDefenderBaseDef, elevationMult, buff10Mult, currentSetup.defenderBaseDef7Map);
        var resShuseiiki7 = computeGenDef7(currentSetup.finalShuseiikiMult, currentSetup.shuseiikiBaseDefSum, elevationMult, buff10Mult, currentSetup.shuseiikiBaseDef7Map);

        currentSetup.def7List = res7.def7List;
        currentSetup.finalTotalDefense = res7.avgGenDef;
        currentSetup.shuseiikiDef7List = resShuseiiki7.def7List;
        currentSetup.shuseiikiTotalDefense = resShuseiiki7.avgGenDef;
        render(currentSetup);
    }

    function run(shouldAutoWeather) {
        try {
            var uCards = AppCards.userCards;
            if (!uCards || uCards.length === 0) return;
            AppCards.setStatusLog("武将防御（19×19守勢域 最大化）最適化計算中... (" + uCards.length + "枚)");

            var elTargetBase = document.getElementById('gendefTargetBase');
            var elCost = document.getElementById('gendefCostDist');
            var elHonkyoSlots = document.getElementById('gendefHonkyoNaiseiSlots');
            var elKyotenSlots = document.getElementById('gendefKyotenNaiseiSlots');
            if (!elTargetBase || !elCost) return;

            var targetBase = elTargetBase.value;
            var isHonkyoDef = (targetBase === 'HONKYO');
            var costDist = elCost.value;
            var honkyoLimit = costDist === '30-25' ? 30.0 : 25.0;
            var kyotenLimit = costDist === '30-25' ? 25.0 : 30.0;
            var maxHonkyoNaisei = Math.max(0, Math.min(2, parseInt(elHonkyoSlots ? elHonkyoSlots.value : '2') || 0));
            var maxKyotenNaisei = Math.max(0, Math.min(9, parseInt(elKyotenSlots ? elKyotenSlots.value : '9') || 0));
            var isReassignMode = (defAdjutantMode !== 'CURRENT');

            var validCards = uCards.filter(function(c) {
                if (AppCards.excludedCardIds.has(c.uniqueId)) return false;
                if (!isReassignMode && c.isAdjutant) return false;
                return true;
            });

            var unifiedPools = SharedDB.buildUnifiedAdjutantPools(uCards, AppCards.excludedCardIds, isReassignMode);
            var allGeneralPool = unifiedPools.generalPool;
            var allMirrorPool = [];
            var seenMirrorKeys = new Set();
            unifiedPools.mirrorPool.forEach(function(m) {
                if (!m) return;
                var mUid = String(m.uniqueId || ''), mNo = getNormalizedBushoNo(m);
                if ((mUid && seenMirrorKeys.has('ID:' + mUid)) || (mNo && seenMirrorKeys.has('NO:' + mNo))) return;
                if (mUid) seenMirrorKeys.add('ID:' + mUid);
                if (mNo) seenMirrorKeys.add('NO:' + mNo);
                allMirrorPool.push(Object.assign({}, m, { uniqueId: mUid, cardNo: mNo || String(m.cardNo || '') }));
            });

            var probeCache = Object.create(null);
            validCards.forEach(function(c) { probeCache[c.uniqueId] = getBestWeatherForCard(c, defAdjutantMode === 'REASSIGN_ALL'); });

            // 各カード単体に最適な副将（特に「護」の錬鏡）を仮当てした場合の「見込み素防加算」と「見込みスキル加算」を事前見積もり
            var estAdjDefMap = Object.create(null);
            var estAdjSkillMap = Object.create(null);
            validCards.forEach(function(c) {
                estAdjDefMap[c.uniqueId] = 0;
                estAdjSkillMap[c.uniqueId] = 0;
                var evE = probeCache[c.uniqueId] && probeCache[c.uniqueId].eval;
                if (!evE || SharedDB.isHaBusho(c)) return;

                if (!isReassignMode) {
                    if (Array.isArray(c.fukusho)) {
                        var firstGE = SharedDB.safeNum(evE.firstGMult, 0);
                        var masterRoleE = evE.hasManualNaisei ? 'active' : (evE.isGuard ? 'guard' : 'passive');
                        var bestWE = (probeCache[c.uniqueId] && probeCache[c.uniqueId].bestWeather) || 'SUN';
                        c.fukusho.forEach(function(rawFk) {
                            if (!rawFk) return;
                            estAdjDefMap[c.uniqueId] += calcAdjutantAvgDefBonus(c, rawFk);
                            var inf = getMirrorInfoWithRenkyo(rawFk);
                            if (inf || isTeisenAdjutantObject(rawFk)) {
                                estAdjSkillMap[c.uniqueId] += firstGE * (resolveAdjutantCopyRate(c, rawFk, inf) / 100);
                            } else {
                                var gC = buildGeneralAdjutantCand(rawFk, masterRoleE, bestWE, true);
                                if (gC) estAdjSkillMap[c.uniqueId] += SharedDB.safeNum(gC.genGMult, 0);
                            }
                        });
                    }
                } else if (SharedDB.safeNum(c.maxFukushoCost, 0) > 0) {
                    var copyUnitE = SharedDB.safeNum(evE.firstGMult, 0) > 0 ? SharedDB.safeNum(evE.firstGMult, 0) : SharedDB.safeNum(evE.gMult, 0);
                    var simMaster = {
                        card: c,
                        currentMasterCost: SharedDB.safeNum(c.originalCost !== undefined ? c.originalCost : c.cost, 4.5),
                        maxCost: SharedDB.safeNum(c.maxFukushoCost, 4.5),
                        baseCopyGVal: copyUnitE,
                        isShuseiikiMaster: Boolean(evE.hasShuseiiki),
                        firstIsGenOnly: Boolean(evE.firstIsGenOnly),
                        isSameBaseAsDefended: true
                    };
                    var simPicked = selectBestAdjutantsForMaster(simMaster, [], 0, allMirrorPool, [], new Set(), new Set(), 250000, 18000);
                    simPicked.forEach(function(ch) {
                        estAdjDefMap[c.uniqueId] += SharedDB.safeNum(ch.defBonus, 0);
                        estAdjSkillMap[c.uniqueId] += copyUnitE * (SharedDB.safeNum(ch.copyRate, 0) / 100);
                    });
                }
            });

            var effectiveCostMap = Object.create(null);
            var preTeisenAssignedMap = Object.create(null);
            var usedTeisenCardIds = new Set();
            var usedTeisenCardNos = new Set();
            validCards.forEach(function(c) { effectiveCostMap[c.uniqueId] = SharedDB.safeNum(c.originalCost !== undefined ? c.originalCost : c.cost, 4.5); });

            if (defAdjutantMode === 'CURRENT') {
                validCards.forEach(function(c) { if (cardHasEquippedTeisen(c)) effectiveCostMap[c.uniqueId] = 1.0; });
            } else {
                var allTeisenMirrors = allMirrorPool.filter(isTeisenMirrorItem);
                if (defAdjutantMode === 'FILL_EMPTY') {
                    validCards.forEach(function(c) {
                        if (cardHasEquippedTeisen(c)) {
                            effectiveCostMap[c.uniqueId] = 1.0;
                            if (Array.isArray(c.fukusho)) c.fukusho.forEach(function(fk) {
                                if (fk && isTeisenAdjutantObject(fk)) {
                                    if (fk.uniqueId) usedTeisenCardIds.add(String(fk.uniqueId));
                                    var fn = getNormalizedBushoNo(fk);
                                    if (fn) usedTeisenCardNos.add(fn);
                                }
                            });
                        }
                    });
                }
                var unequippedTeisen = allTeisenMirrors.filter(function(m) {
                    var mn = getNormalizedBushoNo(m);
                    return !usedTeisenCardIds.has(String(m.uniqueId)) && (!mn || !usedTeisenCardNos.has(mn));
                });
                if (unequippedTeisen.length > 0) {
                    var minTeisenCost = unequippedTeisen.reduce(function(mn, m) {
                        return Math.min(mn, SharedDB.safeNum((m.card && m.card.cost) !== undefined ? m.card.cost : m.cost, 4.0));
                    }, 4.0);

                    // 帝仙鏡は「2枠とも護の錬鏡で埋まる守勢域武将」の副将枠を潰さないよう、それ以外の高コスト主力カードへ優先割り当て
                    var teisenCands = validCards.filter(function(c) {
                        if (effectiveCostMap[c.uniqueId] <= 1.0 + 1e-6) return false;
                        var origC = SharedDB.safeNum(c.originalCost !== undefined ? c.originalCost : c.cost, 4.5);
                        if (SharedDB.isHaBusho(c) || String(c.rarity || '').toUpperCase() !== 'SL' || origC <= 1.0 + 1e-6 || SharedDB.safeNum(c.maxFukushoCost, 0) < minTeisenCost - 1e-6) return false;
                        var ev = probeCache[c.uniqueId] && probeCache[c.uniqueId].eval;
                        return Boolean(ev && (ev.gMult > 0 || ev.perSameCountryMult > 0 || ev.dmgReduce > 0 || ev.hasShuseiiki));
                    }).sort(function(a, b) {
                        var evA = probeCache[a.uniqueId].eval, evB = probeCache[b.uniqueId].eval;
                        var hasHeavyGoA = (evA.hasShuseiiki && estAdjDefMap[a.uniqueId] >= 100000) ? 1 : 0;
                        var hasHeavyGoB = (evB.hasShuseiiki && estAdjDefMap[b.uniqueId] >= 100000) ? 1 : 0;
                        if (hasHeavyGoA !== hasHeavyGoB) return hasHeavyGoA - hasHeavyGoB;

                        var origA = SharedDB.safeNum(a.originalCost !== undefined ? a.originalCost : a.cost, 4.5);
                        var origB = SharedDB.safeNum(b.originalCost !== undefined ? b.originalCost : b.cost, 4.5);
                        if (Math.abs(origB - origA) > 1e-6) return origB - origA;
                        return SharedDB.safeNum(evB.gMult, 0) - SharedDB.safeNum(evA.gMult, 0);
                    });

                    for (var ci = 0; ci < teisenCands.length && unequippedTeisen.length > 0; ci++) {
                        var tgt = teisenCands[ci];
                        var maxFkC = SharedDB.safeNum(tgt.maxFukushoCost, 0);
                        for (var ti = 0; ti < unequippedTeisen.length; ti++) {
                            var candT = unequippedTeisen[ti];
                            if (!isAdjutantRarityAllowed(tgt, candT) || !isAdjutantAllowedByNameAndNo(tgt, [], candT)) continue;
                            var tc = SharedDB.safeNum((candT.card && candT.card.cost) !== undefined ? candT.card.cost : candT.cost, 4.0);
                            if (tc <= maxFkC + 1e-6) {
                                preTeisenAssignedMap[tgt.uniqueId] = candT;
                                usedTeisenCardIds.add(String(candT.uniqueId));
                                var tNoP = getNormalizedBushoNo(candT);
                                if (tNoP) usedTeisenCardNos.add(tNoP);
                                effectiveCostMap[tgt.uniqueId] = 1.0;
                                unequippedTeisen.splice(ti, 1);
                                break;
                            }
                        }
                    }
                }
            }

            // 19×19マス防衛力の基準値（Pass 1 初期値 → Pass 2 実測値フィードバック）
            var refBaseDef19 = 250000;
            var refMult19 = 18000;

            function executePlanPass(passRefBaseDef19, passRefMult19) {
                var multFactor19 = 1 + SharedDB.safeNum(passRefMult19, 18000) / 100;
                var baseDefUnit19 = Math.max(1000, SharedDB.safeNum(passRefBaseDef19, 250000)) / 100;

                // 19×19マス総防御力への貢献度スコア算出関数
                var calcContribution19 = function(c, ev, baseG, adjSkillEst, adjDefEst, sameMult, redMult, isSameBaseAsTarget) {
                    var cBaseDef = SharedDB.safeNum(c.baseDefense !== undefined ? c.baseDefense : c.defense, 1000) + SharedDB.safeNum(adjDefEst, 0);
                    // 守勢域武将が防衛対象拠点側に配置された場合：その武将の素防（護副将加算込）× (1 + 19×19倍率/100) が丸ごと19×19防御力になる！
                    var shuseiikiStatContrib = (ev.hasShuseiiki && isSameBaseAsTarget) ? (cBaseDef * multFactor19) : 0;

                    // スキル倍率の19×19貢献：
                    // - 武将専用スキル（無縫郭・守勢域・守勢・天衣無縫）は全拠点どこにあっても19×19有効
                    // - 兵士共用スキル（帝聖郭・帝聖壁）は防衛対象拠点側（isSameBaseAsTarget）のみ19×19有効
                    var effSkill19 = ev.isGeneralOnlySkill
                        ? (baseG + adjSkillEst)
                        : (isSameBaseAsTarget ? (baseG + adjSkillEst) : (baseG + adjSkillEst) * 0.05);
                    var skillContrib = (effSkill19 + sameMult * 4 + redMult * 15) * baseDefUnit19;

                    return shuseiikiStatContrib + skillContrib;
                };

                var frontSameBasePool = [], frontOtherBasePool = [], guardBoundPool = [], guardGlobalPool = [], nanbanPassivePool = [];
                for (var i = 0; i < validCards.length; i++) {
                    var c = validCards[i];
                    if (usedTeisenCardIds.has(String(c.uniqueId))) continue;
                    var bestEv = probeCache[c.uniqueId];
                    var ev = bestEv && bestEv.eval;
                    if (!ev || (ev.gMult <= 0 && ev.perSameCountryMult <= 0 && ev.dmgReduce <= 0 && !ev.hasShuseiiki)) continue;

                    var effCost = effectiveCostMap[c.uniqueId];
                    var pG = SharedDB.safeNum(ev.passiveGMult, 0);
                    var pSame = SharedDB.safeNum(ev.passivePerCountryMult, 0);
                    var pRed = SharedDB.safeNum(ev.passiveDmgReduce, 0);
                    var gEligG = SharedDB.safeNum(ev.guardEligibleGMult, 0);
                    var gEligSame = SharedDB.safeNum(ev.guardEligiblePerCountryMult, 0);
                    var gEligRed = SharedDB.safeNum(ev.guardEligibleDmgReduce, 0);
                    var aG = SharedDB.safeNum(ev.activeGMult, 0);
                    var aSame = SharedDB.safeNum(ev.activePerCountryMult, 0);
                    var aRed = SharedDB.safeNum(ev.activeDmgReduce, 0);

                    var estSkill = SharedDB.safeNum(estAdjSkillMap[c.uniqueId], 0);
                    var estDef = SharedDB.safeNum(estAdjDefMap[c.uniqueId], 0);

                    var baseItem = {
                        card: c, effectiveCost: effCost, cost: effCost,
                        firstGMult: ev.firstGMult, firstIsGenOnly: Boolean(ev.firstIsGenOnly),
                        perSameCountryMult: ev.perSameCountryMult, reqCountry: ev.reqCountry, dmgReduce: ev.dmgReduce,
                        isBound: ev.mustBeSameBase, isPassive: ev.isPassive,
                        isGuard: ev.isGuard, isGeneralOnlyPassive: Boolean(ev.isGeneralOnlyPassive),
                        isGeneralOnlySkill: Boolean(ev.isGeneralOnlySkill),
                        hasShuseiiki: Boolean(ev.hasShuseiiki),
                        hasManualNaisei: Boolean(ev.hasManualNaisei), weather: bestEv.bestWeather
                    };

                    if (ev.isPassive && !ev.isGuard && (pG > 0 || pSame > 0 || pRed > 0 || ev.hasShuseiiki)) {
                        nanbanPassivePool.push(Object.assign({}, baseItem, {
                            gScore: calcContribution19(c, ev, pG, estSkill, estDef, pSame, pRed, true) + effCost * 1000,
                            rawGMult: pG,
                            rawGenOnlyGMult: SharedDB.safeNum(ev.passiveGenOnlyGMult, 0),
                            rawTroopSharedGMult: SharedDB.safeNum(ev.passiveTroopSharedGMult, 0),
                            perSameCountryMult: pSame, dmgReduce: pRed, isManualNaisei: false
                        }));
                    }

                    // 警護デッキ候補（警護明記スキル または 武将専用パッシブ＝四神の帝守勢域・天帝の守勢 等）
                    if (ev.isGuard || ev.isGeneralOnlyPassive) {
                        var guardBaseG = ev.isGuard ? pG : gEligG;
                        var guardBaseSame = ev.isGuard ? pSame : gEligSame;
                        var guardBaseRed = ev.isGuard ? pRed : gEligRed;
                        var gVal = calcContribution19(c, ev, guardBaseG, estSkill, estDef, guardBaseSame, guardBaseRed, true);
                        if (gVal > 0) {
                            var gItem = Object.assign({}, baseItem, {
                                gScore: gVal, tMult: gVal, gMult: gVal, rawGMult: guardBaseG,
                                rawGenOnlyGMult: guardBaseG,
                                rawTroopSharedGMult: 0,
                                perSameCountryMult: guardBaseSame, dmgReduce: guardBaseRed,
                                isManualNaisei: false
                            });
                            if (ev.mustBeSameBase || ev.isGeneralOnlyPassive) guardBoundPool.push(gItem);
                            else guardGlobalPool.push(gItem);
                        }
                    }

                    // 表デッキ候補
                    if (!ev.isGuard) {
                        if (ev.isPassive && (pG > 0 || pSame > 0 || pRed > 0 || ev.hasShuseiiki)) {
                            var commonP = {
                                rawGMult: pG,
                                rawGenOnlyGMult: SharedDB.safeNum(ev.passiveGenOnlyGMult, 0),
                                rawTroopSharedGMult: SharedDB.safeNum(ev.passiveTroopSharedGMult, 0),
                                perSameCountryMult: pSame, dmgReduce: pRed, isManualNaisei: false
                            };
                            frontSameBasePool.push(Object.assign({}, baseItem, commonP, {
                                gScore: calcContribution19(c, ev, pG, estSkill, estDef, pSame, pRed, true)
                            }));
                            if (!ev.mustBeSameBase) {
                                frontOtherBasePool.push(Object.assign({}, baseItem, commonP, {
                                    gScore: calcContribution19(c, ev, pG, estSkill, 0, pSame, pRed, false)
                                }));
                            }
                        }
                        if (ev.hasManualNaisei && (aG > 0 || aSame > 0 || aRed > 0)) {
                            var maxFkC = SharedDB.safeNum(c.maxFukushoCost, 0);
                            var maxLvC = getMaxSkillLevel(c);
                            var adjBonus = maxFkC > 0 ? (maxFkC * 2000) : 0;
                            var lvBonus = maxLvC >= 10 ? 1500 : 0;
                            var commonA = {
                                rawGMult: aG,
                                rawGenOnlyGMult: SharedDB.safeNum(ev.activeGenOnlyGMult, 0),
                                rawTroopSharedGMult: SharedDB.safeNum(ev.activeTroopSharedGMult, 0),
                                perSameCountryMult: aSame, dmgReduce: aRed, isManualNaisei: true
                            };
                            frontSameBasePool.push(Object.assign({}, baseItem, commonA, {
                                gScore: calcContribution19(c, ev, aG, estSkill, estDef, aSame, aRed, true) + adjBonus + lvBonus
                            }));
                            if (!ev.mustBeSameBase) {
                                frontOtherBasePool.push(Object.assign({}, baseItem, commonA, {
                                    gScore: calcContribution19(c, ev, aG, estSkill, 0, aSame, aRed, false) + adjBonus + lvBonus
                                }));
                            }
                        }
                    }
                }

                var dedupByCardNo = function(pool, usedNosSet) {
                    var bestMap = Object.create(null);
                    pool.forEach(function(it) {
                        var cNo = getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId);
                        if (usedNosSet && usedNosSet.has(cNo)) return;
                        if (!bestMap[cNo] || it.gScore > bestMap[cNo].gScore) bestMap[cNo] = it;
                    });
                    return Object.values(bestMap);
                };

                var usedNos = new Set();

                // 1. 警護デッキ最優先最適化（四神の帝守勢域などの守勢域・武将専用パッシブは防衛拠点側警護へ優先配置）
                var pickedHGuards = [], pickedKGuards = [];
                if (isHonkyoDef) {
                    pickedHGuards = SharedDB.solveKnapsackDP(honkyoLimit, dedupByCardNo(guardBoundPool.concat(guardGlobalPool), usedNos)).picked;
                    pickedHGuards.forEach(function(g) { usedNos.add(getNormalizedBushoNo(g.card) || String(g.card.uniqueId)); });
                    pickedKGuards = SharedDB.solveKnapsackDP(kyotenLimit, dedupByCardNo(guardGlobalPool, usedNos)).picked;
                    pickedKGuards.forEach(function(g) { usedNos.add(getNormalizedBushoNo(g.card) || String(g.card.uniqueId)); });
                } else {
                    pickedKGuards = SharedDB.solveKnapsackDP(kyotenLimit, dedupByCardNo(guardBoundPool.concat(guardGlobalPool), usedNos)).picked;
                    pickedKGuards.forEach(function(g) { usedNos.add(getNormalizedBushoNo(g.card) || String(g.card.uniqueId)); });
                    pickedHGuards = SharedDB.solveKnapsackDP(honkyoLimit, dedupByCardNo(guardGlobalPool, usedNos)).picked;
                    pickedHGuards.forEach(function(g) { usedNos.add(getNormalizedBushoNo(g.card) || String(g.card.uniqueId)); });
                }

                // 2. 南蛮モード太守5枠
                var pickedNanbanTaishu = [];
                if (isNanbanMode) {
                    var allPassN = dedupByCardNo(nanbanPassivePool, usedNos);
                    var sortNanban = function(a, b) {
                        var scA = a.gScore - (a.effectiveCost <= 3.0 + 1e-6 ? 50000000 : 0);
                        var scB = b.gScore - (b.effectiveCost <= 3.0 + 1e-6 ? 50000000 : 0);
                        return scB - scA;
                    };
                    var pureN = allPassN.filter(function(x) { return !x.hasManualNaisei; }).sort(sortNanban);
                    for (var ni = 0; ni < pureN.length && pickedNanbanTaishu.length < 5; ni++) {
                        pickedNanbanTaishu.push(pureN[ni]);
                        usedNos.add(getNormalizedBushoNo(pureN[ni].card) || String(pureN[ni].card.uniqueId));
                    }
                    if (pickedNanbanTaishu.length < 5) {
                        var fbN = allPassN.filter(function(x) { return !usedNos.has(getNormalizedBushoNo(x.card) || String(x.card.uniqueId)); }).sort(sortNanban);
                        for (var ni2 = 0; ni2 < fbN.length && pickedNanbanTaishu.length < 5; ni2++) {
                            pickedNanbanTaishu.push(fbN[ni2]);
                            usedNos.add(getNormalizedBushoNo(fbN[ni2].card) || String(fbN[ni2].card.uniqueId));
                        }
                    }
                }

                // 3. 表デッキ最適化（守勢域拠点側で「護」錬鏡付きの守勢域武将が溢れていれば表にも拾い、無縫郭は他拠点でも高評価）
                var hManualSlots = [], kManualSlots = [], pickedHPassives = [], pickedKPassives = [];
                var filterPassiveOnly = function(p) { return p.filter(function(x) { return !x.isManualNaisei && x.isPassive; }); };
                var filterNaiseiOnly = function(p) { return p.filter(function(x) { return Boolean(x.isManualNaisei); }); };

                var fillDeck = function(limit, maxNaisei, maxBoundNaisei, pool, manualsOut, passivesOut) {
                    var nPicked = maxNaisei > 0 ? solveDeckKnapsackWithNaiseiLimits(limit, maxNaisei, maxBoundNaisei, dedupByCardNo(filterNaiseiOnly(pool), usedNos)) : [];
                    nPicked.forEach(function(it) { usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.uniqueId)); manualsOut.push(it); });
                    var usedC = nPicked.reduce(function(s, x) { return s + x.effectiveCost; }, 0);
                    var pPicked = solveDeckKnapsackWithNaiseiLimits(Math.max(0, limit - usedC), 0, 0, dedupByCardNo(filterPassiveOnly(pool), usedNos));
                    pPicked.forEach(function(it) { usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.uniqueId)); passivesOut.push(it); });
                };

                if (isHonkyoDef) {
                    fillDeck(kyotenLimit, maxKyotenNaisei, 0, frontOtherBasePool, kManualSlots, pickedKPassives);
                    fillDeck(honkyoLimit, maxHonkyoNaisei, Math.min(1, maxHonkyoNaisei), frontSameBasePool, hManualSlots, pickedHPassives);
                } else {
                    fillDeck(honkyoLimit, maxHonkyoNaisei, 0, frontOtherBasePool, hManualSlots, pickedHPassives);
                    fillDeck(kyotenLimit, maxKyotenNaisei, Math.min(1, maxKyotenNaisei), frontSameBasePool, kManualSlots, pickedKPassives);
                }

                // 本拠⇔拠点コスト端数スワップ＆空き枠再充填
                (function optimizeCrossDeckSwaps() {
                    var calcC = function(m, p) { return m.reduce(function(s, x) { return s + x.effectiveCost; }, 0) + p.reduce(function(s, x) { return s + x.effectiveCost; }, 0); };
                    var hPoolBase = isHonkyoDef ? frontSameBasePool : frontOtherBasePool;
                    var kPoolBase = isHonkyoDef ? frontOtherBasePool : frontSameBasePool;
                    for (var iter = 0; iter < 6; iter++) {
                        var curH = calcC(hManualSlots, pickedHPassives), curK = calcC(kManualSlots, pickedKPassives);
                        var bestGain = 0, bestAction = null;
                        var trySwap = function(listH, listK, type) {
                            for (var hi = 0; hi < listH.length; hi++) {
                                if (!listH[hi] || listH[hi].isBound) continue;
                                for (var ki = 0; ki < listK.length; ki++) {
                                    if (!listK[ki] || listK[ki].isBound) continue;
                                    var diff = listK[ki].effectiveCost - listH[hi].effectiveCost;
                                    if (Math.abs(diff) < 1e-6) continue;
                                    var nH = curH + diff, nK = curK - diff;
                                    if (nH > honkyoLimit + 1e-6 || nK > kyotenLimit + 1e-6) continue;
                                    var simU = new Set(usedNos), addH = [], addK = [];
                                    var rH = honkyoLimit - nH, rK = kyotenLimit - nK;
                                    if (rH >= rK) {
                                        if (rH >= 0.5 - 1e-6) { addH = solveDeckKnapsackWithNaiseiLimits(rH, 0, 0, dedupByCardNo(filterPassiveOnly(hPoolBase), simU)); addH.forEach(function(x) { simU.add(getNormalizedBushoNo(x.card) || String(x.card.uniqueId)); }); }
                                        if (rK >= 0.5 - 1e-6) { addK = solveDeckKnapsackWithNaiseiLimits(rK, 0, 0, dedupByCardNo(filterPassiveOnly(kPoolBase), simU)); }
                                    } else {
                                        if (rK >= 0.5 - 1e-6) { addK = solveDeckKnapsackWithNaiseiLimits(rK, 0, 0, dedupByCardNo(filterPassiveOnly(kPoolBase), simU)); addK.forEach(function(x) { simU.add(getNormalizedBushoNo(x.card) || String(x.card.uniqueId)); }); }
                                        if (rH >= 0.5 - 1e-6) { addH = solveDeckKnapsackWithNaiseiLimits(rH, 0, 0, dedupByCardNo(filterPassiveOnly(hPoolBase), simU)); }
                                    }
                                    var g = addH.reduce(function(s, x) { return s + x.gScore; }, 0) + addK.reduce(function(s, x) { return s + x.gScore; }, 0);
                                    if (g > bestGain + 1e-6) { bestGain = g; bestAction = { type: type, hi: hi, ki: ki, addH: addH, addK: addK }; }
                                }
                            }
                        };
                        trySwap(hManualSlots, kManualSlots, 'MANUAL');
                        trySwap(pickedHPassives, pickedKPassives, 'PASSIVE');
                        if (!bestAction) break;
                        if (bestAction.type === 'MANUAL') { var t1 = hManualSlots[bestAction.hi]; hManualSlots[bestAction.hi] = kManualSlots[bestAction.ki]; kManualSlots[bestAction.ki] = t1; }
                        else { var t2 = pickedHPassives[bestAction.hi]; pickedHPassives[bestAction.hi] = pickedKPassives[bestAction.ki]; pickedKPassives[bestAction.ki] = t2; }
                        bestAction.addH.forEach(function(x) { usedNos.add(getNormalizedBushoNo(x.card) || String(x.card.uniqueId)); pickedHPassives.push(x); });
                        bestAction.addK.forEach(function(x) { usedNos.add(getNormalizedBushoNo(x.card) || String(x.card.uniqueId)); pickedKPassives.push(x); });
                    }
                })();

                hManualSlots.sort(function(a, b) { return (a.isBound !== b.isBound) ? (a.isBound ? -1 : 1) : (b.gScore - a.gScore); });
                kManualSlots.sort(function(a, b) { return (a.isBound !== b.isBound) ? (a.isBound ? -1 : 1) : (b.gScore - a.gScore); });
                pickedHPassives.sort(function(a, b) { return b.gScore - a.gScore; });
                pickedKPassives.sort(function(a, b) { return b.gScore - a.gScore; });
                pickedHGuards.sort(function(a, b) { return b.gScore - a.gScore; });
                pickedKGuards.sort(function(a, b) { return b.gScore - a.gScore; });

                var activeSlots = {};
                for (var hi2 = 0; hi2 < hManualSlots.length; hi2++) activeSlots['h' + hi2] = hManualSlots[hi2];
                for (var ki2 = 0; ki2 < kManualSlots.length; ki2++) activeSlots['k' + ki2] = kManualSlots[ki2];
                if (shouldAutoWeather) Object.keys(activeSlots).forEach(function(sId) { if (activeSlots[sId].weather) AppCards.slotWeathers[sId] = activeSlots[sId].weather; });

                var allActiveItems = [];
                Object.keys(activeSlots).forEach(function(sId) {
                    var it = activeSlots[sId];
                    var curW = shouldAutoWeather ? it.weather : (AppCards.slotWeathers[sId] || it.weather || 'SUN');
                    var reEv = evaluateCardGenDef(it.card, curW, defAdjutantMode === 'REASSIGN_ALL');
                    it.rawGMult = reEv.activeGMult;
                    it.rawGenOnlyGMult = SharedDB.safeNum(reEv.activeGenOnlyGMult, 0);
                    it.rawTroopSharedGMult = SharedDB.safeNum(reEv.activeTroopSharedGMult, 0);
                    it.firstGMult = reEv.firstGMult > 0 ? reEv.firstGMult : reEv.activeGMult;
                    it.firstIsGenOnly = Boolean(reEv.firstIsGenOnly);
                    it.perSameCountryMult = reEv.activePerCountryMult;
                    it.reqCountry = reEv.reqCountry;
                    it.dmgReduce = reEv.activeDmgReduce;
                    it.masterRole = 'active';
                    it.slotWeather = curW;
                    it.isSameBaseAsDefended = isHonkyoDef ? (sId.indexOf('h') === 0) : (sId.indexOf('k') === 0);
                    it.isExactDefendedBaseSlot = isHonkyoDef ? (sId === 'h0') : (sId === 'k0');
                    it.isGuardMaster = false;
                    allActiveItems.push(it);
                });

                pickedNanbanTaishu.forEach(function(x) { x.masterRole = 'passive'; x.slotWeather = 'SUN'; x.isSameBaseAsDefended = true; x.isExactDefendedBaseSlot = true; x.isGuardMaster = false; });
                pickedHPassives.forEach(function(x) { x.masterRole = 'passive'; x.slotWeather = 'SUN'; x.isSameBaseAsDefended = isHonkyoDef; x.isExactDefendedBaseSlot = isHonkyoDef; x.isGuardMaster = false; });
                pickedKPassives.forEach(function(x) { x.masterRole = 'passive'; x.slotWeather = 'SUN'; x.isSameBaseAsDefended = !isHonkyoDef; x.isExactDefendedBaseSlot = !isHonkyoDef; x.isGuardMaster = false; });
                pickedHGuards.forEach(function(x) { x.masterRole = 'guard'; x.slotWeather = 'SUN'; x.isSameBaseAsDefended = isHonkyoDef; x.isExactDefendedBaseSlot = isHonkyoDef; x.isGuardMaster = true; });
                pickedKGuards.forEach(function(x) { x.masterRole = 'guard'; x.slotWeather = 'SUN'; x.isSameBaseAsDefended = !isHonkyoDef; x.isExactDefendedBaseSlot = !isHonkyoDef; x.isGuardMaster = true; });

                var allSelectedItems = pickedNanbanTaishu.concat(allActiveItems, pickedHPassives, pickedKPassives, pickedHGuards, pickedKGuards);
                var assignedAdjutantsMap = (defAdjutantMode === 'CURRENT') ? null : Object.create(null);
                var adjutantAddedGenBuffMap = Object.create(null);
                var adjutantAddedShuseiikiBuffMap = Object.create(null);
                var adjutantAddedBaseDefMap = Object.create(null);
                var adjutantGrantedShuseiikiMap = Object.create(null);
                var usedAdjutantCostMap = Object.create(null);
                var additionalAdjutantGenBuff = 0;
                var additionalAdjutantShuseiikiBuff = 0;

                var allDeckUsedIds = new Set(), allDeckUsedNos = new Set();
                allSelectedItems.forEach(function(x) {
                    allDeckUsedIds.add(String(x.card.uniqueId));
                    var xNo = getNormalizedBushoNo(x.card);
                    if (xNo) allDeckUsedNos.add(xNo);
                });

                // 副将割り当て優先順位：
                // 防衛対象拠点に配置された「守勢域武将」を最優先（weight +50,000,000）にし、「護」の錬鏡を最優先で装着させる！
                var masterList = [];
                allSelectedItems.forEach(function(it) {
                    if (it.card && SharedDB.safeNum(it.card.maxFukushoCost, 0) > 0) {
                        var rWeight = (SharedDB.RARITY_ORDER[String(it.card.rarity || 'SL').toUpperCase()] || 1) * 1000000;
                        var itOrigC = SharedDB.safeNum(it.card.originalCost !== undefined ? it.card.originalCost : it.card.cost, 4.5);
                        var itCurC = SharedDB.safeNum(effectiveCostMap[it.card.uniqueId], itOrigC);
                        var isShuseiikiOnTarget = Boolean(it.hasShuseiiki && it.isSameBaseAsDefended);
                        var shuseiikiPrio = isShuseiikiOnTarget ? 50000000 : 0;
                        var activeOriginBonus = (it.masterRole === 'active' && it.isExactDefendedBaseSlot) ? 500000 : 0;
                        masterList.push({
                            card: it.card,
                            role: it.masterRole || (it.isGuardMaster ? 'guard' : 'passive'),
                            slotWeather: it.slotWeather || 'SUN',
                            currentMasterCost: itCurC, targetMasterCost: itOrigC,
                            isSameBaseAsDefended: Boolean(it.isSameBaseAsDefended),
                            isExactDefendedBaseSlot: Boolean(it.isExactDefendedBaseSlot),
                            isGuardMaster: Boolean(it.isGuardMaster),
                            isShuseiikiMaster: isShuseiikiOnTarget,
                            firstIsGenOnly: Boolean(it.firstIsGenOnly),
                            maxCost: SharedDB.safeNum(it.card.maxFukushoCost, 4.5),
                            baseCopyGVal: getMasterCopyUnitValue(it.card, it),
                            priority: shuseiikiPrio + activeOriginBonus + rWeight + SharedDB.safeNum(it.rawGMult, 0) * 1000
                        });
                    }
                });
                masterList.sort(function(a, b) { return b.priority - a.priority; });

                var usedMirrorIds = new Set(), usedMirrorNos = new Set();
                masterList.forEach(function(master) {
                    var mCard = master.card, mKey = String(mCard.uniqueId);
                    adjutantAddedGenBuffMap[mKey] = 0;
                    adjutantAddedShuseiikiBuffMap[mKey] = 0;
                    adjutantAddedBaseDefMap[mKey] = 0;
                    usedAdjutantCostMap[mKey] = 0;
                    var existing = [];
                    if ((defAdjutantMode === 'CURRENT' || defAdjutantMode === 'FILL_EMPTY') && Array.isArray(mCard.fukusho)) {
                        mCard.fukusho.forEach(function(rawFk) {
                            if (!isAdjutantRarityAllowed(mCard, rawFk) || !isAdjutantAllowedByNameAndNo(mCard, existing, rawFk)) return;
                            var fkCostEx = SharedDB.safeNum((rawFk.card && rawFk.card.cost) !== undefined ? rawFk.card.cost : rawFk.cost, 0);
                            if (!canPlaceAdjutantOnMaster(master.currentMasterCost, usedAdjutantCostMap[mKey], master.maxCost, fkCostEx)) return;
                            var inf = getMirrorInfoWithRenkyo(rawFk), isTeisenFk = isTeisenAdjutantObject(rawFk);
                            var isGoFk = isGoAdjutantCard(rawFk);
                            var defBEx = calcAdjutantAvgDefBonus(mCard, rawFk);
                            usedAdjutantCostMap[mKey] += fkCostEx;
                            adjutantAddedBaseDefMap[mKey] += defBEx;

                            var fkId = String(rawFk.uniqueId || rawFk.id || ''), fkNo = getNormalizedBushoNo(rawFk);
                            if (fkId) usedMirrorIds.add(fkId); if (fkNo) usedMirrorNos.add(fkNo);

                            if (inf || isTeisenFk) {
                                var rate = resolveAdjutantCopyRate(mCard, rawFk, inf);
                                var addG = master.baseCopyGVal * (rate / 100);
                                additionalAdjutantGenBuff += addG;
                                adjutantAddedGenBuffMap[mKey] += addG;
                                if (master.firstIsGenOnly || master.isSameBaseAsDefended) {
                                    additionalAdjutantShuseiikiBuff += addG;
                                    adjutantAddedShuseiikiBuffMap[mKey] += addG;
                                }
                                var lblStr = isTeisenFk
                                    ? ((isGoFk ? '[護]' : '') + '帝仙鏡 ' + rate + '% [C1化]' + (defBEx > 0 ? (' 防+' + defBEx.toLocaleString()) : ''))
                                    : (formatMirrorLabelWithCost(inf, rate, isGoFk) + (defBEx > 0 ? (' 防+' + defBEx.toLocaleString()) : ''));
                                existing.push(Object.assign({}, rawFk, { cardNo: fkNo || String(rawFk.cardNo || ''), copyRate: rate, defBonus: defBEx, isGoAdjutant: isGoFk, label: lblStr }));
                            } else {
                                var gCandEx = buildGeneralAdjutantCand(rawFk, master.role, master.slotWeather || 'SUN', master.isExactDefendedBaseSlot);
                                if (gCandEx) {
                                    additionalAdjutantGenBuff += gCandEx.genGMult;
                                    adjutantAddedGenBuffMap[mKey] += gCandEx.genGMult;
                                    if (gCandEx.isGeneralOnlySkill || master.isSameBaseAsDefended) {
                                        additionalAdjutantShuseiikiBuff += gCandEx.genGMult;
                                        adjutantAddedShuseiikiBuffMap[mKey] += gCandEx.genGMult;
                                    }
                                    if (gCandEx.isShuseiiki) adjutantGrantedShuseiikiMap[mKey] = true;
                                    existing.push(Object.assign({}, rawFk, { cardNo: fkNo || String(rawFk.cardNo || ''), defBonus: defBEx, isGoAdjutant: isGoFk, label: gCandEx.label }));
                                } else {
                                    existing.push(Object.assign({}, rawFk, {
                                        cardNo: fkNo || String(rawFk.cardNo || ''),
                                        defBonus: defBEx,
                                        isGoAdjutant: isGoFk,
                                        label: (isGoFk ? '[護]' : '') + (rawFk.label || '一般副将') + (defBEx > 0 ? (' 防+' + defBEx.toLocaleString()) : '')
                                    }));
                                }
                            }
                        });
                    }
                    if (assignedAdjutantsMap) assignedAdjutantsMap[mKey] = existing;
                });

                if (defAdjutantMode !== 'CURRENT') {
                    var availableMirrors = allMirrorPool.filter(function(m) {
                        var u = String(m.uniqueId || ''), n = getNormalizedBushoNo(m);
                        return (!u || !allDeckUsedIds.has(u)) && (!n || !allDeckUsedNos.has(n)) && (!u || !usedTeisenCardIds.has(u)) && (!n || !usedTeisenCardNos.has(n));
                    });
                    var availableGeneralPool = allGeneralPool.filter(function(gc) {
                        var u = String(gc.uniqueId || ''), n = getNormalizedBushoNo(gc);
                        return (!u || !allDeckUsedIds.has(u)) && (!n || !allDeckUsedNos.has(n)) && (!u || !usedTeisenCardIds.has(u)) && (!n || !usedTeisenCardNos.has(n));
                    });

                    masterList.forEach(function(master) {
                        var mCard = master.card, mKey = String(mCard.uniqueId);
                        var maxSlots = String(mCard.rarity || 'SL').toUpperCase() === 'SL' ? 2 : 1;
                        var currentAssigned = assignedAdjutantsMap[mKey];

                        if (preTeisenAssignedMap[mCard.uniqueId] && currentAssigned.length < maxSlots) {
                            var tW = preTeisenAssignedMap[mCard.uniqueId], tC = tW.card || tW, tNo = getNormalizedBushoNo(tW) || getNormalizedBushoNo(tC);
                            var tCost = SharedDB.safeNum(tC.cost, 4.0);
                            if (isAdjutantRarityAllowed(mCard, tC) && isAdjutantAllowedByNameAndNo(mCard, currentAssigned, tC) && (!tNo || !usedMirrorNos.has(tNo)) && canPlaceAdjutantOnMaster(master.currentMasterCost, usedAdjutantCostMap[mKey], master.maxCost, tCost)) {
                                var tRate = resolveAdjutantCopyRate(mCard, tC, { type: 'teiren', label: '帝錬鏡', rate: 100 });
                                var isGoT = isGoAdjutantCard(tC);
                                var defBT = calcAdjutantAvgDefBonus(mCard, tC);
                                usedAdjutantCostMap[mKey] += tCost;
                                adjutantAddedBaseDefMap[mKey] += defBT;
                                if (tW.uniqueId) usedMirrorIds.add(String(tW.uniqueId)); if (tNo) usedMirrorNos.add(tNo);
                                currentAssigned.push({
                                    name: tC.name || '副将の帝仙鏡', cardNo: tNo || '', imageSrc: tC.imageSrc || '', rarity: tC.rarity || 'SL',
                                    cost: tCost, baseDefense: SharedDB.safeNum(tC.baseDefense, 0), baseDefenseDetails: tC.baseDefenseDetails || tC.defenseDetails || null,
                                    defBonus: defBT, isGoAdjutant: isGoT,
                                    label: (isGoT ? '[護]' : '') + '帝仙鏡 ' + tRate + '% [主将C1化]' + (defBT > 0 ? (' 防+' + defBT.toLocaleString()) : ''),
                                    copyRate: tRate, uniqueId: tW.uniqueId, info: { type: 'senkyo', rate: tRate }
                                });
                                var addGT = master.baseCopyGVal * (tRate / 100);
                                additionalAdjutantGenBuff += addGT;
                                adjutantAddedGenBuffMap[mKey] += addGT;
                                if (master.firstIsGenOnly || master.isSameBaseAsDefended) {
                                    additionalAdjutantShuseiikiBuff += addGT;
                                    adjutantAddedShuseiikiBuffMap[mKey] += addGT;
                                }
                            }
                        }

                        if (currentAssigned.length >= maxSlots) return;
                        var unusedMirrors = availableMirrors.filter(function(fk) {
                            var u = String(fk.uniqueId || ''), n = getNormalizedBushoNo(fk);
                            return (!u || !usedMirrorIds.has(u)) && (!n || !usedMirrorNos.has(n));
                        });
                        var validGenCands = [];
                        availableGeneralPool.forEach(function(gc) {
                            var u = String(gc.uniqueId || ''), n = getNormalizedBushoNo(gc);
                            if (!isAdjutantRarityAllowed(mCard, gc) || (u && usedMirrorIds.has(u)) || (n && usedMirrorNos.has(n))) return;
                            var gC = buildGeneralAdjutantCand(gc, master.role, master.slotWeather || 'SUN', master.isExactDefendedBaseSlot);
                            if (gC) validGenCands.push(gC);
                        });

                        var chosenList = selectBestAdjutantsForMaster(
                            master, currentAssigned, usedAdjutantCostMap[mKey], unusedMirrors, validGenCands,
                            usedMirrorIds, usedMirrorNos, passRefBaseDef19, passRefMult19
                        );
                        chosenList.forEach(function(ch) {
                            var chId = String(ch.uniqueId || ''), chNo = getNormalizedBushoNo(ch);
                            if (chNo && usedMirrorNos.has(chNo)) return;
                            if (chId) usedMirrorIds.add(chId); if (chNo) usedMirrorNos.add(chNo);
                            usedAdjutantCostMap[mKey] += SharedDB.safeNum((ch.card && ch.card.cost) !== undefined ? ch.card.cost : ch.cost, 0);
                            var chDefB = SharedDB.safeNum(ch.defBonus, calcAdjutantAvgDefBonus(mCard, ch));
                            adjutantAddedBaseDefMap[mKey] += chDefB;
                            currentAssigned.push(ch);

                            var isGenOnlyEff = (ch.isGeneralSkill && ch.genStats) ? Boolean(ch.isGeneralOnlySkill) : Boolean(master.firstIsGenOnly);
                            var addG = (ch.isGeneralSkill && ch.genStats)
                                ? SharedDB.safeNum(ch.genStats.defG, 0)
                                : master.baseCopyGVal * (resolveAdjutantCopyRate(mCard, ch, ch.info) / 100);
                            additionalAdjutantGenBuff += addG;
                            adjutantAddedGenBuffMap[mKey] += addG;
                            if (isGenOnlyEff || master.isSameBaseAsDefended) {
                                additionalAdjutantShuseiikiBuff += addG;
                                adjutantAddedShuseiikiBuffMap[mKey] += addG;
                            }
                            if (ch.isShuseiiki) adjutantGrantedShuseiikiMap[mKey] = true;
                        });
                    });
                }

                var defendedBaseAllItems = (isHonkyoDef
                    ? hManualSlots.concat(pickedHPassives, pickedHGuards)
                    : kManualSlots.concat(pickedKPassives, pickedKGuards)
                ).concat(pickedNanbanTaishu);

                var shuseiikiDefenders = defendedBaseAllItems.filter(function(it) {
                    var uKey = String(it.card.uniqueId);
                    return Boolean(it.hasShuseiiki || adjutantGrantedShuseiikiMap[uKey]);
                });

                var pureGenMult = additionalAdjutantGenBuff;
                var pureShuseiikiMult = additionalAdjutantShuseiikiBuff;
                var dmgReduceSum = 0;

                allSelectedItems.forEach(function(it) {
                    var gAll = SharedDB.safeNum(it.rawGMult, 0);
                    var gGenOnly = SharedDB.safeNum(it.rawGenOnlyGMult, 0);
                    var gTroopShared = SharedDB.safeNum(it.rawTroopSharedGMult, 0);

                    pureGenMult += gAll;
                    pureShuseiikiMult += gGenOnly + (it.isSameBaseAsDefended ? gTroopShared : 0);

                    if (it.perSameCountryMult > 0 && it.reqCountry) {
                        var cBonus = it.perSameCountryMult * countMatchingCountryCards(defendedBaseAllItems, it.reqCountry);
                        pureGenMult += cBonus;
                        pureShuseiikiMult += cBonus;
                    }
                    dmgReduceSum += SharedDB.safeNum(it.dmgReduce, 0);
                });

                var calcListTotal = function(list) {
                    return list.reduce(function(s, pIt) {
                        var adjG = adjutantAddedGenBuffMap[String(pIt.card.uniqueId)] || 0;
                        var sameB = (pIt.perSameCountryMult > 0 && pIt.reqCountry) ? pIt.perSameCountryMult * countMatchingCountryCards(defendedBaseAllItems, pIt.reqCountry) : 0;
                        return s + SharedDB.safeNum(pIt.rawGMult, 0) + adjG + sameB;
                    }, 0);
                };

                // 素防御力集計ヘルパー（本体素防 ＋ 副将「護」ステータス加算[通常レアリティ倍率 or 錬鏡100/85/70/60%]）
                var calcBaseDefStatsForItems = function(itemsList) {
                    var bodyAvgSum = 0;
                    var adjAvgSum = 0;
                    var map7 = Object.create(null);
                    DEF_COLUMNS.forEach(function(col) { map7[col] = 0; });

                    itemsList.forEach(function(it) {
                        var c = it && it.card;
                        if (!c) return;
                        var cAvgBase = SharedDB.safeNum(c.baseDefense !== undefined ? c.baseDefense : c.defense, 1000);
                        bodyAvgSum += cAvgBase;

                        var adjs = assignedAdjutantsMap ? assignedAdjutantsMap[String(c.uniqueId)] : (Array.isArray(c.fukusho) ? c.fukusho : []);
                        if (Array.isArray(adjs)) {
                            adjs.forEach(function(fk) {
                                if (!fk) return;
                                adjAvgSum += calcAdjutantAvgDefBonus(c, fk);
                            });
                        }

                        DEF_COLUMNS.forEach(function(col) {
                            var det = c.baseDefenseDetails || c.defenseDetails;
                            map7[col] += (det && det[col] !== undefined) ? SharedDB.safeNum(det[col], 0) : cAvgBase;
                            if (Array.isArray(adjs)) {
                                adjs.forEach(function(fk) {
                                    if (!fk) return;
                                    var rateFk = getAdjutantDefenseStatusRate(c, fk);
                                    if (rateFk <= 0) return;
                                    var fkC = fk.card || fk, fkDet = fkC.baseDefenseDetails || fkC.defenseDetails;
                                    var fkV = (fkDet && fkDet[col] !== undefined) ? SharedDB.safeNum(fkDet[col], 0) : SharedDB.safeNum(fkC.baseDefense !== undefined ? fkC.baseDefense : fkC.defense, 0);
                                    if (fkV > 0) {
                                        map7[col] += Math.floor(fkV * rateFk);
                                    }
                                });
                            }
                        });
                    });

                    return { bodyAvgSum: bodyAvgSum, adjAvgSum: adjAvgSum, avgSum: bodyAvgSum + adjAvgSum, map7: map7 };
                };

                var shuseiikiBaseStats = calcBaseDefStatsForItems(shuseiikiDefenders);
                var baseAllDefStats = calcBaseDefStatsForItems(defendedBaseAllItems);

                var elGo = document.getElementById('optGenDefGoBuff');
                var currentGo = isDefGoEnabled ? SharedDB.safeNum(elGo && elGo.value, defGoBuffValue) : 0;
                var finalGenMult = pureGenMult + currentGo;
                var finalShuseiikiMult = pureShuseiikiMult + currentGo;
                var elevationMult = (defElevation === 'HIGHLAND') ? 1.2 : 1.0;
                var buff10Mult = isDefBuff10 ? 1.1 : 1.0;

                var res7 = computeGenDef7(finalGenMult, baseAllDefStats.avgSum, elevationMult, buff10Mult, baseAllDefStats.map7);
                var resShuseiiki7 = computeGenDef7(finalShuseiikiMult, shuseiikiBaseStats.avgSum, elevationMult, buff10Mult, shuseiikiBaseStats.map7);

                return {
                    isNanbanMode: isNanbanMode, pickedNanbanTaishu: pickedNanbanTaishu,
                    nanbanSavedCost: pickedNanbanTaishu.reduce(function(s, x) { return s + x.effectiveCost; }, 0),
                    nanbanPassiveTotal: calcListTotal(pickedNanbanTaishu),
                    hPassiveTotal: calcListTotal(pickedHPassives),
                    kPassiveTotal: calcListTotal(pickedKPassives),
                    hGuardTotal: calcListTotal(pickedHGuards),
                    kGuardTotal: calcListTotal(pickedKGuards),
                    targetBase: targetBase, honkyoLimit: honkyoLimit, kyotenLimit: kyotenLimit,
                    maxHonkyoNaisei: maxHonkyoNaisei, maxKyotenNaisei: maxKyotenNaisei,
                    honkyoCost: hManualSlots.reduce(function(s, x) { return s + x.effectiveCost; }, 0) + pickedHPassives.reduce(function(s, x) { return s + x.effectiveCost; }, 0),
                    kyotenCost: kManualSlots.reduce(function(s, x) { return s + x.effectiveCost; }, 0) + pickedKPassives.reduce(function(s, x) { return s + x.effectiveCost; }, 0),
                    honkyoGuardCost: pickedHGuards.reduce(function(s, x) { return s + x.effectiveCost; }, 0),
                    kyotenGuardCost: pickedKGuards.reduce(function(s, x) { return s + x.effectiveCost; }, 0),
                    chosenActiveSlots: activeSlots, chosenBasePassives: pickedHPassives, chosenSubPassives: pickedKPassives,
                    chosenBaseGuards: pickedHGuards, chosenSubGuards: pickedKGuards,
                    shuseiikiDefenders: shuseiikiDefenders,
                    shuseiikiBodyBaseDefSum: shuseiikiBaseStats.bodyAvgSum,
                    shuseiikiAdjBaseDefSum: shuseiikiBaseStats.adjAvgSum,
                    shuseiikiBaseDefSum: shuseiikiBaseStats.avgSum,
                    shuseiikiBaseDef7Map: shuseiikiBaseStats.map7,
                    shuseiikiDef7List: resShuseiiki7.def7List,
                    pureShuseiikiMult: pureShuseiikiMult,
                    finalShuseiikiMult: finalShuseiikiMult,
                    shuseiikiTotalDefense: resShuseiiki7.avgGenDef,
                    assignedAdjutantsMap: assignedAdjutantsMap, adjutantAddedGenBuffMap: adjutantAddedGenBuffMap,
                    adjutantAddedBaseDefMap: adjutantAddedBaseDefMap,
                    adjutantGrantedShuseiikiMap: adjutantGrantedShuseiikiMap,
                    effectiveCostMap: effectiveCostMap,
                    totalDefenderBaseDef: baseAllDefStats.avgSum,
                    defenderBaseDef7Map: baseAllDefStats.map7,
                    def7List: res7.def7List,
                    pureGenMult: pureGenMult, finalGenMult: finalGenMult, goBuff: currentGo,
                    dmgReduceSum: Math.min(90, dmgReduceSum), elevation: defElevation,
                    elevationMultiplier: elevationMult, buff10Multiplier: buff10Mult,
                    finalTotalDefense: res7.avgGenDef
                };
            }

            // Pass 1 実行
            var plan1 = executePlanPass(refBaseDef19, refMult19);
            // Pass 2 実行（Pass 1 の実測 19×19素防合計と 19×19総倍率をフィードバックして再最適化）
            var plan2 = executePlanPass(
                Math.max(1000, plan1.shuseiikiBaseDefSum),
                Math.max(100, plan1.finalShuseiikiMult)
            );

            // 19×19マス防御力がより高い方を最終採用
            var bestPlan = (plan2 && plan2.shuseiikiTotalDefense >= plan1.shuseiikiTotalDefense) ? plan2 : plan1;
            currentSetup = bestPlan;

            render(currentSetup);
            AppCards.setStatusLog("武将防御最適化完了 (Ver. 2.13l): 19×19守勢域防御 " + currentSetup.shuseiikiTotalDefense.toLocaleString() + " / 拠点防御 " + currentSetup.finalTotalDefense.toLocaleString());
        } catch (err) {
            console.error("GenDefEngine.run Error:", err);
            AppCards.setStatusLog("武将防御計算エラー: " + err.message, true);
        }
    }

    function getDisplayCard(card, setup) {
        if (!card || !setup || !setup.effectiveCostMap) return card;
        var effC = setup.effectiveCostMap[card.uniqueId];
        var origC = SharedDB.safeNum(card.originalCost !== undefined ? card.originalCost : card.cost, 4.5);
        return (effC === 1.0 && origC > 1.0) ? Object.assign({}, card, { cost: 1.0, hasTeisenkyo: true }) : card;
    }

    function render(setup) {
        var area = document.getElementById('gendefDeckResultArea');
        if (!area || !setup) return;
        var isHonkyoDef = (setup.targetBase === 'HONKYO');
        var baseLabel = isHonkyoDef ? '本拠・塔' : '拠点＋';
        var baseColor = isHonkyoDef ? 'text-amber-400' : 'text-emerald-400';

        var renderActiveSlotHTML = function(slotKey, slotTitle, isAvailable) {
            if (!isAvailable) {
                return '<div class="bg-red-950/20 border border-dashed border-red-900/60 rounded-xl p-2 flex flex-col items-center opacity-60"><div class="w-full flex items-center justify-between pb-1 mb-1 border-b border-red-900/40"><span class="text-[11px] font-bold text-red-400/80">' + slotTitle + '</span><span class="text-[9px] bg-red-950 text-red-300 px-1.5 py-0.5 rounded">配置不可</span></div><div class="w-full aspect-[3/4] border border-dashed border-red-900/40 rounded-lg flex flex-col items-center justify-center text-red-400/70 text-xs mt-1"><span>拠点喪失</span></div></div>';
            }
            var currentW = AppCards.slotWeathers[slotKey] || 'SUN';
            var item = setup.chosenActiveSlots[slotKey];
            var weathers = [{ k: 'SUN', l: '晴', c: 'bg-amber-600 text-white' }, { k: 'CLOUD', l: '曇', c: 'bg-gray-600 text-white' }, { k: 'RAIN', l: '雨', c: 'bg-blue-600 text-white' }, { k: 'SNOW', l: '雪', c: 'bg-cyan-600 text-black font-bold' }];
            var wBtns = weathers.map(function(w) {
                return '<button type="button" onclick="AppCards.changeSlotWeather(\'' + slotKey + '\', \'' + w.k + '\')" class="px-1.5 py-0.5 rounded text-[10px] transition ' + (currentW === w.k ? (w.c + ' font-bold shadow-sm') : 'bg-gray-800 text-gray-400 hover:text-white border border-gray-700') + ' cursor-pointer">' + w.l + '</button>';
            }).join('');

            var cardContent = '<div class="w-full aspect-[3/4] border-2 border-dashed border-gray-800 rounded-lg flex flex-col items-center justify-center text-gray-600 text-xs mt-1"><i class="fa-solid fa-user-slash mb-1 text-base"></i><span>未配置</span></div>';
            if (item) {
                var uKey = String(item.card.uniqueId);
                var adjList = setup.assignedAdjutantsMap ? setup.assignedAdjutantsMap[uKey] : null;
                var totalSlotBuff = SharedDB.safeNum(item.rawGMult, 0) + (setup.adjutantAddedGenBuffMap[uKey] || 0);
                var addedDefB = SharedDB.safeNum(setup.adjutantAddedBaseDefMap && setup.adjutantAddedBaseDefMap[uKey], 0);
                var isShuseiikiMember = Boolean((item.hasShuseiiki || (setup.adjutantGrantedShuseiikiMap && setup.adjutantGrantedShuseiikiMap[uKey])) && item.isSameBaseAsDefended);
                var skillTypeBadge = isShuseiikiMember
                    ? '<div class="absolute -top-2 left-0 bg-amber-500 text-black text-[8px] px-1 rounded-full z-30 font-extrabold pointer-events-none">守勢域19×19</div>'
                    : (item.isGeneralOnlySkill
                        ? '<div class="absolute -top-2 left-0 bg-emerald-600 text-white text-[8px] px-1 rounded-full z-30 font-bold pointer-events-none">武将専用(19×19有効)</div>'
                        : (item.isSameBaseAsDefended
                            ? '<div class="absolute -top-2 left-0 bg-sky-600 text-white text-[8px] px-1 rounded-full z-30 font-bold pointer-events-none">同拠点(19×19有効)</div>'
                            : '<div class="absolute -top-2 left-0 bg-gray-700 text-gray-200 text-[8px] px-1 rounded-full z-30 font-bold pointer-events-none">拠点防のみ</div>'));

                cardContent = '<div class="relative border ' + (isShuseiikiMember ? 'border-amber-400' : (item.isGeneralOnlySkill ? 'border-emerald-400' : 'border-sky-500')) + ' rounded-lg p-1.5 opacity-90 hover:opacity-100 hover:z-40 transition w-full mt-1">' +
                    SharedUI.getCardVisualHTML(getDisplayCard(item.card, setup), adjList) +
                    '<div class="absolute -top-2 -right-2 bg-black border border-emerald-400 text-emerald-300 text-[8px] px-1 rounded-full shadow-md z-10 font-mono text-right leading-tight pointer-events-none">将防+' + SharedDB.formatBuffNum(totalSlotBuff) + '%' + (addedDefB > 0 ? '<br>護+' + addedDefB.toLocaleString() : '') + '</div>' +
                    skillTypeBadge +
                    '</div>';
            }
            return '<div class="bg-sangoku-dark border border-gray-800 rounded-xl p-2 flex flex-col items-center"><div class="w-full flex items-center justify-between pb-1 mb-1 border-b border-gray-800"><span class="text-[11px] font-bold text-gray-300">' + slotTitle + '</span><div class="flex space-x-1">' + wBtns + '</div></div>' + cardContent + '</div>';
        };

        var renderCardListHTML = function(list, isGuard) {
            if (!Array.isArray(list) || list.length === 0) return '<div class="text-xs text-gray-500 p-2 border border-dashed border-gray-800 rounded text-center col-span-full">該当なし</div>';
            return list.map(function(s) {
                var uKey = String(s.card.uniqueId);
                var adjList = setup.assignedAdjutantsMap ? setup.assignedAdjutantsMap[uKey] : null;
                var dispG = SharedDB.safeNum(s.rawGMult, 0) + (setup.adjutantAddedGenBuffMap[uKey] || 0);
                var addedDefB = SharedDB.safeNum(setup.adjutantAddedBaseDefMap && setup.adjutantAddedBaseDefMap[uKey], 0);
                var isShuseiikiMember = Boolean((s.hasShuseiiki || (setup.adjutantGrantedShuseiikiMap && setup.adjutantGrantedShuseiikiMap[uKey])) && s.isSameBaseAsDefended);
                var roleTag = isGuard ? (s.isGeneralOnlyPassive && !s.isGuard ? '(警護/将専)' : '(警護)') : '(自動)';
                var leftBadge = isShuseiikiMember
                    ? '<div class="absolute -top-2 left-0 bg-amber-500 text-black text-[8px] px-1 rounded-full z-30 font-extrabold pointer-events-none">守勢域19×19</div>'
                    : (s.isGeneralOnlySkill
                        ? '<div class="absolute -top-2 left-0 bg-emerald-600 text-white text-[8px] px-1 rounded-full z-30 font-bold pointer-events-none">武将専用</div>'
                        : (s.isSameBaseAsDefended
                            ? '<div class="absolute -top-2 left-0 bg-sky-600 text-white text-[8px] px-1 rounded-full z-30 font-bold pointer-events-none">同拠点19×19有効</div>'
                            : '<div class="absolute -top-2 left-0 bg-gray-700 text-gray-300 text-[8px] px-1 rounded-full z-30 font-bold pointer-events-none">拠点防のみ</div>'));

                return '<div class="relative border ' + (isShuseiikiMember ? 'border-amber-400' : (isGuard ? 'border-purple-500' : 'border-emerald-600/70')) + ' rounded-lg p-1.5 opacity-90 hover:opacity-100 hover:z-40 transition">' +
                    SharedUI.getCardVisualHTML(getDisplayCard(s.card, setup), adjList) +
                    '<div class="absolute -top-2 -right-2 bg-black border ' + (isGuard ? 'border-purple-500 text-purple-400' : 'border-emerald-400 text-emerald-300') + ' text-[8px] px-1 rounded-full shadow-md z-10 font-mono text-right leading-tight pointer-events-none">将防+' + SharedDB.formatBuffNum(dispG) + '% ' + roleTag + (addedDefB > 0 ? '<br><span class="text-amber-300">護防+' + addedDefB.toLocaleString() + '</span>' : '') + '</div>' +
                    leftBadge +
                    '</div>';
            }).join('');
        };

        var shuseiiki7RowsHTML = (setup.shuseiikiDef7List || []).map(function(d7) {
            return '<div class="flex items-center justify-between py-1 px-2.5 rounded bg-amber-950/20 hover:bg-amber-950/40 border border-amber-500/20">' +
                '<span class="text-sm font-bold text-gray-100">' + d7.label + ' <span class="text-[10px] text-amber-300/80 font-mono">(守勢域素防 ' + d7.baseDefense.toLocaleString() + ')</span></span>' +
                '<span class="text-base font-extrabold font-mono tracking-wider text-amber-300">' + d7.totalDefense.toLocaleString() + '</span></div>';
        }).join('');

        var def7RowsHTML = (setup.def7List || []).map(function(d7) {
            return '<div class="flex items-center justify-between py-1 px-2.5 rounded hover:bg-white/5">' +
                '<span class="text-sm font-bold text-gray-200">' + d7.label + ' <span class="text-[10px] text-gray-500 font-mono">(拠点素防 ' + d7.baseDefense.toLocaleString() + ')</span></span>' +
                '<span class="text-base font-extrabold font-mono tracking-wider text-emerald-300">' + d7.totalDefense.toLocaleString() + '</span></div>';
        }).join('');

        var shuseiikiMemberNames = (setup.shuseiikiDefenders || []).map(function(it) {
            var uKey = String(it.card.uniqueId);
            var addD = SharedDB.safeNum(setup.adjutantAddedBaseDefMap && setup.adjutantAddedBaseDefMap[uKey], 0);
            return it.card.name + '(C' + it.effectiveCost.toFixed(1) + (addD > 0 ? '/護+' + addD.toLocaleString() : '') + ')';
        }).join(' / ') || 'なし（※守勢域スキル持ち武将を配置してください）';

        var kyotenSlotsHTML = '';
        for (var ki = 0; ki < 9; ki++) kyotenSlotsHTML += renderActiveSlotHTML('k' + ki, (ki + 3) + '. 拠点' + (ki + 1), ki < setup.maxKyotenNaisei);

        area.className = "space-y-6 animate-flash";
        area.innerHTML = `
            <div class="bg-sangoku-dark border border-sangoku-cardBorder p-5 rounded-xl shadow-lg mb-6">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-3 mb-4">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow">武将防御計算結果 (Ver. 2.13l)</span>
                        <span class="bg-gray-800 border border-gray-600 text-amber-300 text-[10px] font-bold px-2 py-0.5 rounded">兵なし・単騎防御 2種同時表示</span>
                        <h3 class="text-lg font-bold text-white ml-1">【防衛拠点: <span class="${baseColor}">${baseLabel}</span>】</h3>
                    </div>
                    <div class="text-xs font-mono text-gray-300">
                        標高: <b class="${setup.elevation === 'HIGHLAND' ? 'text-amber-300' : 'text-gray-200'}">${setup.elevation === 'HIGHLAND' ? '高地 (×1.2)' : '通常 (×1.0)'}</b> / 課金10%: <b>${isDefBuff10 ? 'ON (×1.1)' : 'OFF'}</b> / 伍・号令: <b class="text-cyan-400">+${setup.goBuff}%</b>
                    </div>
                </div>

                <!-- 2種類の単騎防御力 比較パネル -->
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-6 border-b border-gray-800 pb-6">
                    <!-- ① メイン：19×19マス 自動領地防衛（守勢域）防御力 -->
                    <div class="bg-gradient-to-br from-amber-950/30 via-black/80 to-black/90 border-2 border-amber-500/60 rounded-xl p-4 shadow-[0_0_20px_rgba(245,158,11,0.12)] flex flex-col justify-between">
                        <div>
                            <div class="flex items-center justify-between border-b border-amber-500/30 pb-2 mb-2.5">
                                <div class="flex items-center space-x-2">
                                    <span class="bg-amber-500 text-black text-[10px] font-extrabold px-2 py-0.5 rounded">MAIN</span>
                                    <span class="text-sm font-bold text-amber-300">① 19×19マス 自動領地防衛（守勢域）</span>
                                </div>
                                <span class="text-xs font-mono font-bold text-amber-300">総バフ +${SharedDB.formatBuffNum(setup.finalShuseiikiMult)}%</span>
                            </div>
                            <div class="text-[11px] text-gray-300 bg-black/50 p-2.5 rounded-lg border border-amber-500/20 mb-3 space-y-1 font-mono">
                                <div>出撃する守勢域武将 (<b class="text-amber-300">${(setup.shuseiikiDefenders || []).length}名</b>): <span class="text-white font-sans font-bold">${shuseiikiMemberNames}</span></div>
                                <div>守勢域 素防合計(平均): <b class="text-amber-300">${setup.shuseiikiBaseDefSum.toLocaleString()}</b> <span class="text-gray-400">(本体 ${setup.shuseiikiBodyBaseDefSum.toLocaleString()} ＋ 護副将加算 <b class="text-emerald-300">+${setup.shuseiikiAdjBaseDefSum.toLocaleString()}</b>)</span></div>
                                <div class="text-[10px] text-gray-400 font-sans">※守勢域武将に「護」錬鏡(帝100%/天85%/神70%/大60%)を最優先配置・全拠点武将専用スキル＋${baseLabel}防御スキル適用</div>
                            </div>
                            <div class="space-y-1 mb-3">${shuseiiki7RowsHTML}</div>
                        </div>
                        <div class="text-right bg-black/70 p-3 rounded-xl border border-amber-500/40">
                            <div class="text-[11px] text-amber-300/90">19×19マス 守勢域トータル防御力（7兵科平均）</div>
                            <div class="text-2xl font-extrabold text-amber-300 font-mono">${setup.shuseiikiTotalDefense.toLocaleString()}</div>
                        </div>
                    </div>

                    <!-- ② サブ：その拠点の防衛防御力（拠点自体への攻撃時） -->
                    <div class="bg-black/80 border border-emerald-500/40 rounded-xl p-4 shadow-inner flex flex-col justify-between">
                        <div>
                            <div class="flex items-center justify-between border-b border-gray-700 pb-2 mb-2.5">
                                <div class="flex items-center space-x-2">
                                    <span class="bg-emerald-700 text-white text-[10px] font-bold px-2 py-0.5 rounded">拠点防衛</span>
                                    <span class="text-sm font-bold text-emerald-300">② ${baseLabel} 自体の防衛防御力（兵なし）</span>
                                </div>
                                <span class="text-xs font-mono font-bold text-emerald-400">総バフ +${SharedDB.formatBuffNum(setup.finalGenMult)}%</span>
                            </div>
                            <div class="text-[11px] text-gray-300 bg-black/50 p-2.5 rounded-lg border border-gray-800 mb-3 space-y-1 font-mono">
                                <div>${baseLabel} 配置武将 素防合計(平均): <b class="text-white">${setup.totalDefenderBaseDef.toLocaleString()}</b></div>
                                <div class="text-[10px] text-gray-400 font-sans">※${baseLabel}に配置された全武将（表＋警護＋南蛮太守）が参加し、全拠点有効防御スキルも合算</div>
                            </div>
                            <div class="space-y-1 mb-3">${def7RowsHTML}</div>
                        </div>
                        <div class="text-right bg-black/70 p-3 rounded-xl border border-gray-700">
                            <div class="text-[11px] text-gray-400">${baseLabel} 拠点トータル武将防御力（7兵科平均）</div>
                            <div class="text-2xl font-bold text-emerald-300 font-mono">${setup.finalTotalDefense.toLocaleString()}</div>
                        </div>
                    </div>
                </div>

                <!-- 本拠・塔 デッキ配置 -->
                <div class="mb-6 border border-gray-700 rounded-lg p-4 bg-gray-900/50">
                    <div class="text-md font-bold text-white mb-2 flex justify-between border-b border-gray-700 pb-2">
                        <span><i class="fa-solid fa-chess-rook text-amber-500 mr-2"></i>本拠・塔 デッキ配置 ${isHonkyoDef ? '<span class="text-xs text-amber-300 ml-1">（守勢域拠点：帝聖郭等の兵士共用スキルも19×19有効）</span>' : '<span class="text-xs text-gray-400 ml-1">（他拠点：無縫郭等の武将専用スキルが19×19有効）</span>'}</span>
                        <span class="text-xs font-mono ${setup.honkyoCost > setup.honkyoLimit ? 'text-red-400' : 'text-gray-300'} font-bold">表コスト: ${setup.honkyoCost.toFixed(1)} / ${setup.honkyoLimit.toFixed(1)}</span>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 mb-4">${renderActiveSlotHTML('h0', '1. 本拠', 0 < setup.maxHonkyoNaisei)}${renderActiveSlotHTML('h1', '2. 塔', 1 < setup.maxHonkyoNaisei)}</div>
                    <div class="flex justify-between text-xs text-gray-400 mb-1"><span>本拠パッシブ (${setup.chosenBasePassives.length}枚)</span><span class="font-mono text-emerald-300 font-bold">合計: +${SharedDB.formatBuffNum(setup.hPassiveTotal)}%</span></div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 mb-4">${renderCardListHTML(setup.chosenBasePassives, false)}</div>
                    <div class="mt-4 border-t border-gray-700 pt-2 flex flex-wrap justify-between gap-2 text-xs text-purple-400 mb-1">
                        <span>裏・警護デッキ (${setup.chosenBaseGuards.length}枚 / 警護・武将専用パッシブ有効)</span>
                        <div class="flex items-center space-x-3 font-mono">
                            <span class="text-purple-300 font-bold">警護合計: +${SharedDB.formatBuffNum(setup.hGuardTotal)}%</span>
                            <span class="text-gray-400 font-bold">裏コスト: ${setup.honkyoGuardCost.toFixed(1)} / ${setup.honkyoLimit.toFixed(1)}</span>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">${renderCardListHTML(setup.chosenBaseGuards, true)}</div>
                </div>

                <!-- 拠点＋ デッキ配置 -->
                <div class="border border-gray-700 rounded-lg p-4 bg-gray-900/50">
                    <div class="text-md font-bold text-white mb-2 flex justify-between border-b border-gray-700 pb-2">
                        <span><i class="fa-solid fa-tents text-emerald-400 mr-2"></i>拠点＋ デッキ配置 ${!isHonkyoDef ? '<span class="text-xs text-amber-300 ml-1">（守勢域拠点：帝聖郭等の兵士共用スキルも19×19有効）</span>' : '<span class="text-xs text-gray-400 ml-1">（他拠点：無縫郭等の武将専用スキルが19×19有効）</span>'}</span>
                        <span class="text-xs font-mono ${setup.kyotenCost > setup.kyotenLimit ? 'text-red-400' : 'text-gray-300'} font-bold">表コスト: ${setup.kyotenCost.toFixed(1)} / ${setup.kyotenLimit.toFixed(1)}</span>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">${kyotenSlotsHTML}</div>
                    <div class="flex justify-between text-xs text-gray-400 mb-1"><span>拠点＋パッシブ (${setup.chosenSubPassives.length}枚)</span><span class="font-mono text-emerald-300 font-bold">合計: +${SharedDB.formatBuffNum(setup.kPassiveTotal)}%</span></div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 mb-4">${renderCardListHTML(setup.chosenSubPassives, false)}</div>
                    <div class="mt-4 border-t border-gray-700 pt-2 flex flex-wrap justify-between gap-2 text-xs text-purple-400 mb-1">
                        <span>裏・警護デッキ (${setup.chosenSubGuards.length}枚 / 警護・武将専用パッシブ有効)</span>
                        <div class="flex items-center space-x-3 font-mono">
                            <span class="text-purple-300 font-bold">警護合計: +${SharedDB.formatBuffNum(setup.kGuardTotal)}%</span>
                            <span class="text-gray-400 font-bold">裏コスト: ${setup.kyotenGuardCost.toFixed(1)} / ${setup.kyotenLimit.toFixed(1)}</span>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">${renderCardListHTML(setup.chosenSubGuards, true)}</div>
                </div>
            </div>
        `;
    }

    return {
        run: run,
        setElevation: function(val) {
            defElevation = (val === 'HIGHLAND') ? 'HIGHLAND' : 'NORMAL';
            var isH = (defElevation === 'HIGHLAND');
            var bOff = document.getElementById('btnGenDefElevationOff'), bOn = document.getElementById('btnGenDefElevationOn'), lbl = document.getElementById('labelGenDefElevationStatus');
            if (bOff) bOff.className = "py-1 text-xs font-bold rounded-lg transition " + (isH ? "text-gray-400 hover:text-white" : "bg-gray-700 text-white shadow") + " cursor-pointer";
            if (bOn) bOn.className = "py-1 text-xs font-bold rounded-lg transition " + (isH ? "bg-amber-500 text-black shadow" : "text-gray-400 hover:text-white") + " cursor-pointer";
            if (lbl) lbl.innerHTML = isH ? '<span class="text-amber-400 font-bold">高地 (×1.2)</span>' : '通常 (×1.0)';
            fastUpdateMultiplier();
        },
        changeAdjutantMode: function(val) { defAdjutantMode = val; run(true); },
        setNanbanMode: function(val) { isNanbanMode = Boolean(val); run(true); },
        setBuff10: function(val) {
            isDefBuff10 = val;
            var bOff = document.getElementById('btnGenDefBuff10Off'), bOn = document.getElementById('btnGenDefBuff10On'), lbl = document.getElementById('labelGenDefBuff10Status');
            if (bOff) bOff.className = "py-1 text-xs font-bold rounded-lg transition " + (val ? "text-gray-400 hover:text-white" : "bg-gray-700 text-white shadow") + " cursor-pointer";
            if (bOn) bOn.className = "py-1 text-xs font-bold rounded-lg transition " + (val ? "bg-emerald-600 text-white shadow" : "text-gray-400 hover:text-white") + " cursor-pointer";
            if (lbl) lbl.innerHTML = val ? '<span class="text-emerald-400 font-bold">ON (×1.1)</span>' : 'OFF (×1.0)';
            fastUpdateMultiplier();
        },
        setGoEnabled: function(val) {
            isDefGoEnabled = val;
            var bOff = document.getElementById('btnGenDefGoOff'), bOn = document.getElementById('btnGenDefGoOn'), lbl = document.getElementById('labelGenDefGoStatus');
            var input = document.getElementById('optGenDefGoBuff');
            var curV = SharedDB.safeNum(input && input.value, defGoBuffValue);
            if (bOff) bOff.className = "py-1 text-xs font-bold rounded-lg transition " + (val ? "text-gray-400 hover:text-white" : "bg-gray-700 text-white shadow") + " cursor-pointer";
            if (bOn) bOn.className = "py-1 text-xs font-bold rounded-lg transition " + (val ? "bg-cyan-600 text-white shadow" : "text-gray-400 hover:text-white") + " cursor-pointer";
            if (lbl) lbl.innerHTML = val ? ('<span class="text-cyan-400 font-bold">ON (+' + curV + '%)</span>') : 'OFF (0%)';
            fastUpdateMultiplier();
        },
        updateGoBuff: function(val) {
            defGoBuffValue = SharedDB.safeNum(val, 3000);
            if (isDefGoEnabled) {
                var lbl = document.getElementById('labelGenDefGoStatus');
                if (lbl) lbl.innerHTML = '<span class="text-cyan-400 font-bold">ON (+' + defGoBuffValue + '%)</span>';
            }
            fastUpdateMultiplier();
        }
    };
})();