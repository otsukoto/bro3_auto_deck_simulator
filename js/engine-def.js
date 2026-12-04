// ========================================================
// 【兵士防御計算エンジン】js/engine-def.js (Ver. 2.15)
// 役割：拠点防衛・南蛮太守5枠最適化、内政官枠主将への一般副将「手動防御内政スキル」自動補完（副将専用鏡不足時にレアリティ倍率SL80%/L70%/UR60%/SR50%/R40%で自動採用）、一般副将のコスト変動誤補正＆isGeneralSkill未設定バグ修正、覇武将の自己鏡二重加算バグ＆覚醒割り戻し漏れ修正、スロット別天候反映、7兵科別武将防御力(baseDefenseDetails/defenseDetails)＆副将防御加算の反映、兵・武将で別記載の防御スキルは高い方を武将防御バフに採用、パッシブ武将の副将込み見込み値評価、本拠⇔拠点コスト端数スワップ＆空き枠再充填、内政官スキルの自己鏡合算修正＆fukushoレアリティ自動補完、副将重複No完全排除・主将同名禁止・同一主将への同名副将重複配置禁止、高地(×1.2)スライドボタン自動配置、8兵種×7兵科防御力一覧表示対応
// ========================================================
window.DefEngine = (function() {
    var isDefBuff10 = false;
    var isDefGoEnabled = true;
    var defGoBuffValue = 3000;
    var defElevation = 'NORMAL'; // 'NORMAL' (1.0) | 'HIGHLAND' (1.2)
    var defAdjutantMode = 'REASSIGN_ALL';
    var isNanbanMode = false;
    var currentDefSetup = null;

    var DEF_8_TROOPS = [
        { id: 'JYUDATE',     name: '重盾兵',   tier: '上級兵', type: '剣兵', base: '剣兵', sub: '歩兵', atk: 10,  spd: 7,  defs: { '歩兵': 60,  '槍兵': 270, '弓兵': 260, '騎兵': 280, '斧兵': 48,  '双兵': 56,  '錘兵': 40  }, defaultCount: 0 },
        { id: 'SENPU',       name: '戦斧兵',   tier: '鋭兵',   type: '斧兵', base: '斧兵', sub: '鋭兵', atk: 142, spd: 5,  defs: { '歩兵': 139, '槍兵': 54,  '弓兵': 52,  '騎兵': 50,  '斧兵': 142, '双兵': 155, '錘兵': 105 }, defaultCount: 0 },
        { id: 'SOUKEN',      name: '双剣兵',   tier: '鋭兵',   type: '双兵', base: '双兵', sub: '鋭兵', atk: 105, spd: 13, defs: { '歩兵': 147, '槍兵': 105, '弓兵': 102, '騎兵': 100, '斧兵': 81,  '双兵': 105, '錘兵': 298 }, defaultCount: 0 },
        { id: 'DAISUI',      name: '大錘兵',   tier: '鋭兵',   type: '錘兵', base: '錘兵', sub: '鋭兵', atk: 185, spd: 4,  defs: { '歩兵': 150, '槍兵': 58,  '弓兵': 55,  '騎兵': 53,  '斧兵': 200, '双兵': 70,  '錘兵': 185 }, defaultCount: 0 },
        { id: 'JYUSOU_YARI', name: '重装槍兵', tier: '天兵',   type: '天兵', base: '槍兵', sub: '天兵', atk: 262, spd: 7,  defs: { '歩兵': 280, '槍兵': 200, '弓兵': 126, '騎兵': 274, '斧兵': 184, '双兵': 201, '錘兵': 136 }, defaultCount: 0 },
        { id: 'JYUSOU_YUMI', name: '重装弓兵', tier: '天兵',   type: '天兵', base: '弓兵', sub: '天兵', atk: 286, spd: 4,  defs: { '歩兵': 290, '槍兵': 290, '弓兵': 210, '騎兵': 130, '斧兵': 105, '双兵': 136, '錘兵': 387 }, defaultCount: 0 },
        { id: 'JYUSOU_KIBA', name: '重装騎兵', tier: '天兵',   type: '天兵', base: '騎兵', sub: '天兵', atk: 253, spd: 10, defs: { '歩兵': 302, '槍兵': 140, '弓兵': 300, '騎兵': 220, '斧兵': 260, '双兵': 91,  '錘兵': 240 }, defaultCount: 0 },
        { id: 'KINGUN',      name: '禁軍兵',   tier: '天兵',   type: '天兵', base: '歩兵', sub: '天兵', atk: 141, spd: 3,  defs: { '歩兵': 66,  '槍兵': 312, '弓兵': 336, '騎兵': 303, '斧兵': 85,  '双兵': 71,  '錘兵': 116 }, defaultCount: 0 }
    ];

    var DEF_COLUMNS = ['歩兵', '槍兵', '弓兵', '騎兵', '斧兵', '双兵', '錘兵'];

    var RARITY_RANK = {
        'SL': 7,
        'L':  6,
        'UR': 5,
        'SR': 4,
        'R':  3,
        'UC': 2,
        'C':  1
    };

    function getRarityRank(r) {
        var key = String(r || 'R').toUpperCase().trim();
        return RARITY_RANK[key] !== undefined ? RARITY_RANK[key] : 3;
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
        var mRank = getRarityRank(masterCard.rarity);
        var aRank = getRarityRank(getEffectiveAdjutantRarity(adjObj));
        return aRank <= mRank;
    }

    function getExactBushoName(obj) {
        if (!obj || typeof obj !== 'object') return '';
        var c = obj.card || obj;
        var raw = String(c.name || obj.name || '').trim();
        return raw.replace(/\s+/g, '');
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
        if (!mR || !aR) return false;
        return mR === aR;
    }

    function normalizeCountryForMatch(cVal) {
        var s = String(cVal || '').trim();
        if (s === '群' || s === '群雄') return '他';
        return s;
    }

    function inferCountryFromCardNo(obj) {
        var noStr = getNormalizedBushoNo(obj);
        if (!noStr || noStr.length < 4) return '';
        var head = noStr.charAt(0);
        if (head === '1') return '蜀';
        if (head === '2') return '魏';
        if (head === '3') return '呉';
        if (head === '4') return '他';
        return '';
    }

    function inferTargetCountryFromMirrorText(fkObj) {
        var txt = extractAllAdjutantText(fkObj);
        if (!txt) return '';
        if (/(?:群将|他勢力|勢力が他|他\s*武将|\(他\)|（他）)/.test(txt)) return '他';
        if (/(?:魏将|魏勢力|勢力が魏|魏\s*武将|\(魏\)|（魏）)/.test(txt)) return '魏';
        if (/(?:蜀将|蜀勢力|勢力が蜀|蜀\s*武将|\(蜀\)|（蜀）)/.test(txt)) return '蜀';
        if (/(?:呉将|呉勢力|勢力が呉|呉\s*武将|\(呉\)|（呉）)/.test(txt)) return '呉';
        return '';
    }

    function getResolvedCountry(obj, isMirror) {
        if (!obj || typeof obj !== 'object') return '';
        var card = obj.card || obj;
        if (SharedDB.isHaBusho(card)) return '覇';
        var explicit = normalizeCountryForMatch(card.country || obj.country);
        if (explicit) return explicit;
        if (isMirror) {
            var fromTxt = inferTargetCountryFromMirrorText(obj);
            if (fromTxt) return fromTxt;
        }
        return inferCountryFromCardNo(obj);
    }

    function isSameCountryForMirror(masterCard, adjObj) {
        if (!masterCard || !adjObj) return false;
        var fkCard = adjObj.card || adjObj;
        var mCountry = getResolvedCountry(masterCard, false);
        var fCountry = getResolvedCountry(adjObj, true);
        if (SharedDB.isHaBusho(masterCard) || mCountry === '覇' || SharedDB.isHaBusho(fkCard) || fCountry === '覇') {
            return true;
        }
        if (!mCountry || !fCountry) return false;
        return mCountry === fCountry;
    }

    function extractAllAdjutantText(fkObj) {
        if (!fkObj || typeof fkObj !== 'object') return '';
        var fkCard = fkObj.card || fkObj;
        var parts = [
            fkObj.name, fkObj.label, fkObj.description, fkObj.skillName, fkObj.subSkill,
            fkCard.name, fkCard.label, fkCard.description, fkCard.skillName, fkCard.subSkill
        ];
        if (Array.isArray(fkObj.skills)) {
            fkObj.skills.forEach(function(sk) {
                if (sk) parts.push(sk.name, sk.description);
            });
        }
        if (Array.isArray(fkCard.skills)) {
            fkCard.skills.forEach(function(sk) {
                if (sk) parts.push(sk.name, sk.description);
            });
        }
        return parts.filter(Boolean).join(' ');
    }

    function getTeirenMirrorInfo(fkObj) {
        if (!fkObj || typeof fkObj !== 'object') return null;
        var fkCard = fkObj.card || fkObj;
        var sharedInf = fkObj.info || (SharedDB.getMirrorSkillInfo ? SharedDB.getMirrorSkillInfo(fkCard) : null);
        if (sharedInf && (sharedInf.type === 'renkyo' || sharedInf.type === 'musume_renkyo')) {
            return {
                type: 'teiren',
                subType: sharedInf.type,
                force: sharedInf.force || '',
                label: sharedInf.label || '錬鏡',
                rate: SharedDB.safeNum(sharedInf.rate, 85)
            };
        }
        var txt = extractAllAdjutantText(fkObj);
        if (txt.indexOf('錬鏡') === -1) return null;
        if (txt.indexOf('帝錬鏡') !== -1) return { type: 'teiren', label: '帝錬鏡', rate: 100 };
        if (txt.indexOf('天錬鏡') !== -1) return { type: 'teiren', label: '天錬鏡', rate: 85 };
        if (txt.indexOf('神錬鏡') !== -1) return { type: 'teiren', label: '神錬鏡', rate: 70 };
        if (txt.indexOf('大錬鏡') !== -1) return { type: 'teiren', label: '大錬鏡', rate: 60 };
        return { type: 'teiren', label: '錬鏡', rate: 50 };
    }

    function isMeikyoMirrorObj(fkObj, inf) {
        if (inf && (inf.type === 'meikyo' || String(inf.label || '').indexOf('明鏡') !== -1 || String(inf.label || '').indexOf('明鑑') !== -1)) {
            return true;
        }
        var txt = extractAllAdjutantText(fkObj);
        return txt.indexOf('明鏡') !== -1 || txt.indexOf('明鑑') !== -1;
    }

    function isAnyMirrorObj(fkObj, inf) {
        if (getTeirenMirrorInfo(fkObj)) return true;
        if (isMeikyoMirrorObj(fkObj, inf)) return true;
        if (inf) return true;
        var txt = extractAllAdjutantText(fkObj);
        return txt.indexOf('鏡') !== -1 || txt.indexOf('鑑') !== -1;
    }

    function getMirrorInfoWithTeiren(fkObj) {
        var tInfo = getTeirenMirrorInfo(fkObj);
        if (tInfo) return tInfo;
        return SharedDB.getMirrorSkillInfo ? SharedDB.getMirrorSkillInfo(fkObj) : null;
    }

    function resolveAdjutantCopyRate(masterCard, fkObj, inf) {
        if (!masterCard || !fkObj) return 0;
        if (!isAdjutantRarityAllowed(masterCard, fkObj)) return 0;

        var tInfo = getTeirenMirrorInfo(fkObj);
        if (tInfo) {
            if (!isSameRarityForMirror(masterCard, fkObj)) return 0;
            if (!isSameCountryForMirror(masterCard, fkObj)) return 0;
            return SharedDB.safeNum(tInfo.rate, 100);
        }

        if (isMeikyoMirrorObj(fkObj, inf)) {
            if (!isSameRarityForMirror(masterCard, fkObj)) return 0;
            var mRate = SharedDB.safeNum(fkObj.copyRate, 0) > 0
                ? SharedDB.safeNum(fkObj.copyRate, 0)
                : (inf && SharedDB.safeNum(inf.rate, 0) > 0 ? SharedDB.safeNum(inf.rate, 0) : 80);
            return mRate;
        }

        if (isAnyMirrorObj(fkObj, inf)) {
            if (!isSameRarityForMirror(masterCard, fkObj)) return 0;
            var anyRate = SharedDB.safeNum(fkObj.copyRate, 0) > 0
                ? SharedDB.safeNum(fkObj.copyRate, 0)
                : (inf && SharedDB.safeNum(inf.rate, 0) > 0 ? SharedDB.safeNum(inf.rate, 0) : SharedDB.calcAdjutantEffectiveCopyRate(masterCard, fkObj, inf));
            return anyRate;
        }

        var sharedRate = SharedDB.calcAdjutantEffectiveCopyRate(masterCard, fkObj, inf);
        if (SharedDB.safeNum(sharedRate, 0) > 0) return SharedDB.safeNum(sharedRate, 0);
        if (SharedDB.safeNum(fkObj && fkObj.copyRate, 0) > 0) return SharedDB.safeNum(fkObj.copyRate, 0);
        return 0;
    }

    function getMasterCopyUnitValue(masterCard, item) {
        var firstT = SharedDB.safeNum(item && item.firstTMult, 0);
        var rawT = SharedDB.safeNum(item && item.rawTMult, 0);
        var baseVal = firstT > 0 ? firstT : rawT;
        if (baseVal <= 0) return 0;

        var awakeInfo = SharedDB.getAwakeningInfo ? SharedDB.getAwakeningInfo(masterCard) : null;
        if (awakeInfo && awakeInfo.hasAwakening && awakeInfo.isFirstSkillTarget && awakeInfo.multiplier > 1.0 && firstT > 0) {
            return firstT / awakeInfo.multiplier;
        }
        return baseVal;
    }

    function canPlaceAdjutantOnMaster(masterCurrentCost, usedAdjCost, maxAdjCost, fkCost) {
        var cFk = SharedDB.safeNum(fkCost, 0);
        var cMaster = SharedDB.safeNum(masterCurrentCost, 4.5);
        var cUsed = SharedDB.safeNum(usedAdjCost, 0);
        var cMax = SharedDB.safeNum(maxAdjCost, cMaster);
        if (cFk > cMaster + 1e-6) return false;
        if (cUsed + cFk > cMax + 1e-6) return false;
        return true;
    }

    function selectBestAdjutantsForMaster(master, currentAssigned, usedCost, availableMirrors, validGenCands, usedMirrorIds, usedMirrorNos) {
        var mCard = master.card;
        var mRarity = String(mCard.rarity || 'SL').toUpperCase();
        var maxSlots = mRarity === 'SL' ? 2 : 1;
        var remainingSlots = Math.max(0, maxSlots - currentAssigned.length);
        if (remainingSlots <= 0) return [];

        var masterCurrentCost = SharedDB.safeNum(master.targetMasterCost !== undefined ? master.targetMasterCost : (mCard.originalCost !== undefined ? mCard.originalCost : mCard.cost), 4.5);
        var maxAdjCost = SharedDB.safeNum(master.maxCost, masterCurrentCost);

        var candList = [];
        var seenCandNosInPool = new Set();

        for (var i = 0; i < availableMirrors.length; i++) {
            var m = availableMirrors[i];
            if (!m) continue;
            if (!isAdjutantRarityAllowed(mCard, m)) continue;
            if (!isAdjutantAllowedByNameAndNo(mCard, currentAssigned, m)) continue;
            var mId = String(m.uniqueId || '');
            var mNo = getNormalizedBushoNo(m);
            if ((mId && usedMirrorIds.has(mId)) || (mNo && usedMirrorNos.has(mNo))) continue;
            if (mNo && seenCandNosInPool.has(mNo)) continue;
            if (mNo) seenCandNosInPool.add(mNo);

            var fkCost = SharedDB.safeNum((m.card && m.card.cost) !== undefined ? m.card.cost : m.cost, 0);
            if (!canPlaceAdjutantOnMaster(masterCurrentCost, usedCost, maxAdjCost, fkCost)) continue;

            var ratePct = resolveAdjutantCopyRate(mCard, m, m.info);
            var addT = SharedDB.safeNum(master.baseCopyTVal, 0) * (ratePct / 100);
            var addG = SharedDB.safeNum(master.baseCopyGVal, 0) * (ratePct / 100);
            var defB = SharedDB.safeNum(m.defBonus, 0);
            var score = addT * 100 + addG + defB * 0.05;
            if (score <= 0) continue;

            var normalizedMirrorObj = Object.assign({}, m, {
                cardNo: mNo || String(m.cardNo || ''),
                copyRate: ratePct,
                label: ratePct > 0
                    ? formatMirrorLabelWithCost(m.info || getTeirenMirrorInfo(m), ratePct)
                    : ((m.label || '鏡') + ' (条件不一致 0%)')
            });

            candList.push({
                item: normalizedMirrorObj,
                cost: fkCost,
                addT: addT,
                addG: addG,
                defBonus: defB,
                score: score,
                isGen: false
            });
        }

        for (var j = 0; j < validGenCands.length; j++) {
            var gc = validGenCands[j];
            if (!gc) continue;
            if (!isAdjutantRarityAllowed(mCard, gc)) continue;
            if (!isAdjutantAllowedByNameAndNo(mCard, currentAssigned, gc)) continue;
            var gId = String(gc.uniqueId || '');
            var gNo = getNormalizedBushoNo(gc);
            if ((gId && usedMirrorIds.has(gId)) || (gNo && usedMirrorNos.has(gNo))) continue;
            if (gNo && seenCandNosInPool.has(gNo)) continue;
            if (gNo) seenCandNosInPool.add(gNo);

            var gCost = SharedDB.safeNum((gc.card && gc.card.cost) !== undefined ? gc.card.cost : gc.cost, 0);
            if (!canPlaceAdjutantOnMaster(masterCurrentCost, usedCost, maxAdjCost, gCost)) continue;

            var gT = SharedDB.safeNum(gc.genStats && gc.genStats.defT, SharedDB.safeNum(gc.genTMult, 0));
            var gG = SharedDB.safeNum(gc.genStats && gc.genStats.defG, SharedDB.safeNum(gc.genGMult, 0));
            var gDefB = SharedDB.safeNum(gc.defBonus, 0);
            var gScore = gT * 100 + gG + gDefB * 0.05;
            if (gScore <= 0) continue;

            candList.push({
                item: Object.assign({}, gc, { cardNo: gNo || String(gc.cardNo || ''), isGeneralSkill: true }),
                cost: gCost,
                addT: gT,
                addG: gG,
                defBonus: gDefB,
                score: gScore,
                isGen: true
            });
        }

        var bestCombo = [];
        var bestScore = 0;

        function hasConflictWithChosen(chosenEntries, candidateEntry) {
            for (var ci = 0; ci < chosenEntries.length; ci++) {
                var exItem = chosenEntries[ci].item;
                var nItem = candidateEntry.item;
                var exName = getExactBushoName(exItem);
                var nName = getExactBushoName(nItem);
                var exNo = getNormalizedBushoNo(exItem);
                var nNo = getNormalizedBushoNo(nItem);
                if (exName && nName && exName === nName) return true;
                if (exNo && nNo && exNo === nNo) return true;
            }
            return false;
        }

        function searchCombo(idx, countPicked, curCostSum, scoreSum, chosenArr) {
            if (scoreSum > bestScore + 1e-6) {
                bestScore = scoreSum;
                bestCombo = chosenArr.slice();
            }
            if (countPicked >= remainingSlots || idx >= candList.length) return;

            for (var k = idx; k < candList.length; k++) {
                var cnd = candList[k];
                if (usedCost + curCostSum + cnd.cost > maxAdjCost + 1e-6) continue;
                if (hasConflictWithChosen(chosenArr, cnd)) continue;
                chosenArr.push(cnd);
                searchCombo(k + 1, countPicked + 1, curCostSum + cnd.cost, scoreSum + cnd.score, chosenArr);
                chosenArr.pop();
            }
        }

        searchCombo(0, 0, 0, 0, []);
        return bestCombo.map(function(entry) { return entry.item; });
    }

    function getElevationMultiplier() {
        return defElevation === 'HIGHLAND' ? 1.2 : 1.0;
    }

    function syncElevationUI() {
        var isHigh = (defElevation === 'HIGHLAND');
        var btnOff = document.getElementById('btnDefElevationOff');
        var btnOn = document.getElementById('btnDefElevationOn');
        var lbl = document.getElementById('labelDefElevationStatus');
        if (isHigh) {
            if (btnOff) btnOff.className = "py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
            if (btnOn) btnOn.className = "py-1 text-xs font-bold rounded-lg transition bg-amber-500 text-black shadow cursor-pointer";
            if (lbl) lbl.innerHTML = '<span class="text-amber-400 font-bold">高地 (×1.2)</span>';
        } else {
            if (btnOff) btnOff.className = "py-1 text-xs font-bold rounded-lg transition bg-gray-700 text-white shadow cursor-pointer";
            if (btnOn) btnOn.className = "py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
            if (lbl) lbl.textContent = "通常 (×1.0)";
        }
    }

    function restoreEssentialControls() {
        var keepIds = ['defTargetBase', 'defCostDist', 'defHonkyoNaiseiSlots', 'defKyotenNaiseiSlots', 'btnDefBuff10Off', 'btnDefBuff10On', 'labelDefBuff10Status'];
        for (var i = 0; i < keepIds.length; i++) {
            var el = document.getElementById(keepIds[i]);
            if (!el) continue;
            var cur = el;
            for (var d = 0; d < 6 && cur && cur.tagName !== 'BODY'; d++) {
                if (cur.style && cur.style.display === 'none') {
                    cur.style.display = '';
                }
                cur = cur.parentElement;
            }
        }
    }

    function findBuff10Anchor() {
        var b10 = document.getElementById('btnDefBuff10On') || document.getElementById('btnDefBuff10Off') || document.getElementById('labelDefBuff10Status');
        if (b10) {
            var cur = b10.parentElement;
            for (var d = 0; d < 4 && cur; d++) {
                var txt = cur.textContent || '';
                if (txt.indexOf('10%UP') !== -1 || txt.indexOf('課金') !== -1) {
                    if (cur.parentElement && (getComputedStyle(cur.parentElement).display === 'grid' || getComputedStyle(cur.parentElement).display === 'flex')) {
                        return { parent: cur.parentElement, insertAfter: cur, isSibling: true };
                    }
                    if (cur.parentElement) {
                        return { parent: cur.parentElement, insertAfter: cur, isSibling: false };
                    }
                }
                cur = cur.parentElement;
            }
        }
        return null;
    }

    function ensureElevationBesideBuff10UI() {
        var host = document.getElementById('defElevationBesideBuff10Area');
        if (!host) {
            var anchor = findBuff10Anchor();
            if (!anchor || !anchor.parent) return;
            host = document.createElement('div');
            host.id = 'defElevationBesideBuff10Area';
            if (anchor.isSibling) {
                host.className = "bg-black/50 border border-gray-800 rounded-xl p-3 flex flex-col justify-between";
            } else {
                host.className = "mt-2 bg-black/50 border border-gray-800 rounded-xl p-3 flex flex-col justify-between";
            }
            if (anchor.insertAfter && anchor.insertAfter.nextSibling) {
                anchor.parent.insertBefore(host, anchor.insertAfter.nextSibling);
            } else {
                anchor.parent.appendChild(host);
            }
        }
        if (host.getAttribute('data-initialized') === '1') {
            syncElevationUI();
            return;
        }

        host.innerHTML = `
            <div class="flex items-center justify-between mb-1.5">
                <span class="text-xs font-bold text-gray-200"><i class="fa-solid fa-mountain text-amber-400 mr-1"></i>標高 (高地×1.2)</span>
                <span id="labelDefElevationStatus" class="text-xs font-mono text-gray-400">通常 (×1.0)</span>
            </div>
            <div class="grid grid-cols-2 gap-1.5 bg-gray-900 p-1 rounded-xl border border-gray-800">
                <button type="button" id="btnDefElevationOff" onclick="DefEngine.setElevation('NORMAL')"
                    class="py-1 text-xs font-bold rounded-lg transition bg-gray-700 text-white shadow cursor-pointer">通常 (×1.0)</button>
                <button type="button" id="btnDefElevationOn" onclick="DefEngine.setElevation('HIGHLAND')"
                    class="py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer">高地 (×1.2)</button>
            </div>
        `;
        host.setAttribute('data-initialized', '1');
        syncElevationUI();
    }

    function containerHasEssentialControl(container) {
        if (!container) return false;
        var essentialIds = ['defTargetBase', 'defCostDist', 'defHonkyoNaiseiSlots', 'defKyotenNaiseiSlots', 'btnDefBuff10Off', 'btnDefBuff10On', 'btnDefGoOff', 'btnDefGoOn', 'defElevationBesideBuff10Area', 'def8TroopInputsArea', 'defDeckResultArea'];
        for (var i = 0; i < essentialIds.length; i++) {
            var cEl = document.getElementById(essentialIds[i]);
            if (cEl && container.contains(cEl)) return true;
        }
        return false;
    }

    function cleanupLegacyControls() {
        var legacyIds = ['defTroop', 'defTroopCount', 'defMatchup', 'defMatchupMult', 'labelDefMatchupStatus'];
        for (var i = 0; i < legacyIds.length; i++) {
            var el = document.getElementById(legacyIds[i]);
            if (el) {
                var box = el.closest ? el.closest('.legacy-def-control') : null;
                if (!box && el.parentElement && el.parentElement.childElementCount <= 2 && !containerHasEssentialControl(el.parentElement)) {
                    box = el.parentElement;
                }
                if (box && box.id !== 'def8TroopInputsArea' && box.id !== 'defDeckResultArea' && !containerHasEssentialControl(box)) {
                    box.style.display = 'none';
                } else {
                    el.style.display = 'none';
                    if (el.parentElement && el.parentElement.tagName === 'LABEL' && !containerHasEssentialControl(el.parentElement)) {
                        el.parentElement.style.display = 'none';
                    }
                }
            }
        }
        restoreEssentialControls();
    }

    function getTroopBaseDefense(troop, enemyDefType) {
        if (!troop || !troop.defs) {
            return SharedDB.safeNum(troop && troop.defense, 100);
        }
        if (enemyDefType && enemyDefType !== 'ALL_AVG' && troop.defs[enemyDefType] !== undefined) {
            return SharedDB.safeNum(troop.defs[enemyDefType], 100);
        }
        var sum = 0;
        for (var i = 0; i < DEF_COLUMNS.length; i++) {
            sum += SharedDB.safeNum(troop.defs[DEF_COLUMNS[i]], 0);
        }
        return sum / DEF_COLUMNS.length;
    }

    function find8TroopAnchor() {
        var resArea = document.getElementById('defDeckResultArea');
        if (resArea && resArea.parentNode) {
            return { parent: resArea.parentNode, before: resArea };
        }
        var defTab = document.getElementById('tab-def') || document.getElementById('defTabContent') || document.querySelector('[data-section="def"]');
        if (defTab) {
            return { parent: defTab, before: null };
        }
        var mainEl = document.querySelector('main') || document.body;
        if (mainEl) {
            return { parent: mainEl, before: null };
        }
        return null;
    }

    function ensure8TroopInputsUI() {
        cleanupLegacyControls();
        ensureElevationBesideBuff10UI();
        var host = document.getElementById('def8TroopInputsArea');
        if (!host) {
            var anchor = find8TroopAnchor();
            if (!anchor || !anchor.parent) return;
            host = document.createElement('div');
            host.id = 'def8TroopInputsArea';
            if (anchor.before) {
                anchor.parent.insertBefore(host, anchor.before);
            } else {
                anchor.parent.appendChild(host);
            }
        }
        if (host.getAttribute('data-initialized') === '1') {
            return;
        }

        var colOpts = ['<option value="ALL_AVG" selected>7兵科平均</option>'].concat(
            DEF_COLUMNS.map(function(col) {
                return '<option value="' + col + '">' + col + '防御力</option>';
            })
        ).join('');

        var inputsHtml = DEF_8_TROOPS.map(function(tr) {
            var avgDef = Math.round(getTroopBaseDefense(tr, 'ALL_AVG') * 10) / 10;
            return `
                <div class="bg-black/50 border border-gray-800 hover:border-sky-500/50 rounded-lg p-2.5 transition">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold text-white">${tr.name}</span>
                        <span class="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 text-amber-300 font-mono">${tr.tier}</span>
                    </div>
                    <div class="text-[10px] text-gray-400 font-mono mb-1.5" id="defTroopStat_${tr.id}">
                        基礎防: <b class="text-sky-300">${avgDef}</b> (歩${tr.defs['歩兵']}/槍${tr.defs['槍兵']}/弓${tr.defs['弓兵']}/騎${tr.defs['騎兵']}/斧${tr.defs['斧兵']}/双${tr.defs['双兵']}/錘${tr.defs['錘兵']})
                    </div>
                    <input type="number" min="0" step="100" id="defTroopCount_${tr.id}" value="0"
                        oninput="DefEngine.on8TroopInputChange()"
                        class="w-full bg-gray-900 border border-gray-700 focus:border-sky-400 rounded px-2 py-1 text-xs font-mono text-white"
                        placeholder="兵数を入力">
                </div>
            `;
        }).join('');

        host.innerHTML = `
            <div class="bg-sangoku-dark border border-sangoku-cardBorder p-4 rounded-xl shadow-lg mb-6">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-2.5 mb-3">
                    <div class="flex items-center space-x-2">
                        <i class="fa-solid fa-shield text-sky-400"></i>
                        <span class="text-sm font-bold text-white">8兵種 兵数入力（重盾・戦斧・双剣・大錘・重装槍弓騎・禁軍）</span>
                    </div>
                    <div class="flex items-center space-x-1.5 text-xs">
                        <span class="text-gray-400">防御対象兵科:</span>
                        <select id="defEnemyDefType" onchange="DefEngine.on8TroopInputChange()"
                            class="bg-gray-900 border border-gray-700 text-sky-300 rounded px-2 py-1 text-xs font-bold">
                            ${colOpts}
                        </select>
                    </div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                    ${inputsHtml}
                </div>
            </div>
        `;
        host.setAttribute('data-initialized', '1');
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', ensure8TroopInputsUI);
        } else {
            setTimeout(ensure8TroopInputsUI, 0);
        }
    }

    function refresh8TroopStatLabels(enemyDefType) {
        for (var i = 0; i < DEF_8_TROOPS.length; i++) {
            var tr = DEF_8_TROOPS[i];
            var elStat = document.getElementById('defTroopStat_' + tr.id);
            if (elStat) {
                var val = getTroopBaseDefense(tr, enemyDefType);
                var dispVal = Math.round(val * 10) / 10;
                elStat.innerHTML = '基礎防: <b class="text-sky-300">' + dispVal + '</b> (歩' + tr.defs['歩兵'] + '/槍' + tr.defs['槍兵'] + '/弓' + tr.defs['弓兵'] + '/騎' + tr.defs['騎兵'] + '/斧' + tr.defs['斧兵'] + '/双' + tr.defs['双兵'] + '/錘' + tr.defs['錘兵'] + ')';
            }
        }
    }

    function read8TroopCounts() {
        ensure8TroopInputsUI();
        var elEnemy = document.getElementById('defEnemyDefType');
        var enemyDefType = elEnemy ? elEnemy.value : 'ALL_AVG';
        refresh8TroopStatLabels(enemyDefType);

        var list = [];
        var totalCount = 0;
        var weightedBaseDefSum = 0;

        for (var i = 0; i < DEF_8_TROOPS.length; i++) {
            var tr = DEF_8_TROOPS[i];
            var inp = document.getElementById('defTroopCount_' + tr.id);
            var cnt = inp ? Math.max(0, parseInt(inp.value, 10) || 0) : 0;
            var baseD = getTroopBaseDefense(tr, enemyDefType);
            totalCount += cnt;
            weightedBaseDefSum += baseD * cnt;
            list.push({
                id: tr.id,
                name: tr.name,
                tier: tr.tier,
                type: tr.type,
                base: tr.base,
                sub: tr.sub,
                defs: tr.defs,
                count: cnt,
                baseDefense: baseD
            });
        }

        var avgBaseDef = totalCount > 0 ? (weightedBaseDefSum / totalCount) : getTroopBaseDefense(DEF_8_TROOPS[0], enemyDefType);
        return {
            items: list,
            totalCount: totalCount,
            weightedBaseDefSum: weightedBaseDefSum,
            enemyDefType: enemyDefType,
            representativeTroopData: {
                name: enemyDefType === 'ALL_AVG' ? '8兵種(7兵科平均)' : ('8兵種(' + enemyDefType + '防御)'),
                defense: avgBaseDef,
                base: enemyDefType === 'ALL_AVG' ? '全兵科' : enemyDefType,
                sub: '全兵士',
                type: '全兵士'
            }
        };
    }

    var defSkillCache = Object.create(null);

    var GENERAL_ADJUTANT_RARITY_RATES = {
        'SL': 0.80,
        'L':  0.70,
        'UR': 0.60,
        'SR': 0.50,
        'R':  0.40,
        'UC': 0.30,
        'C':  0.20
    };

    function getGeneralAdjutantRarityRatio(rarity) {
        var r = String(rarity || 'R').toUpperCase();
        return GENERAL_ADJUTANT_RARITY_RATES[r] !== undefined ? GENERAL_ADJUTANT_RARITY_RATES[r] : 0.40;
    }

    function getMaxSkillLevel(card) {
        var maxLv = 0;
        var skills = (card && card.skills) || [];
        for (var i = 0; i < skills.length; i++) {
            var s = skills[i];
            if (!s) continue;
            var m = String(s.name || '').match(/LV\s*([0-9]+)/i);
            if (m) {
                var lv = parseInt(m[1], 10);
                if (!isNaN(lv) && lv > maxLv) maxLv = lv;
            }
        }
        return maxLv;
    }

    function hasTeisenKeywordInText(txt) {
        if (!txt) return false;
        return txt.indexOf('帝仙鏡') !== -1 ||
               txt.indexOf('仙鏡') !== -1 ||
               txt.indexOf('コストが1') !== -1 ||
               txt.indexOf('コストを1') !== -1;
    }

    function isTeisenAdjutantObject(fk) {
        if (!fk || typeof fk !== 'object') return false;
        var inf = SharedDB.getMirrorSkillInfo ? SharedDB.getMirrorSkillInfo(fk) : null;
        if (inf && (inf.type === 'senkyo' || inf.type === 'teisen' || inf.type === 'teisenkyo')) return true;
        var topTxt = extractAllAdjutantText(fk) + ' ' + (inf ? String(inf.label || '') : '');
        if (hasTeisenKeywordInText(topTxt)) return true;
        return false;
    }

    function isTeisenMirrorItem(m) {
        if (!m) return false;
        if (m.info && (m.info.type === 'senkyo' || m.info.type === 'teisen' || m.info.type === 'teisenkyo')) return true;
        if (m.card && isTeisenAdjutantObject(m.card)) return true;
        return isTeisenAdjutantObject(m);
    }

    function cardHasEquippedTeisen(c) {
        if (!c) return false;
        if (c.hasTeisenkyo) return true;
        if (c.originalCost !== undefined && SharedDB.safeNum(c.originalCost, 0) > 1.0 + 1e-6 && SharedDB.safeNum(c.cost, 4.5) <= 1.0 + 1e-6) {
            return true;
        }
        if (Array.isArray(c.fukusho) && c.fukusho.some(isTeisenAdjutantObject)) {
            return true;
        }
        if (Array.isArray(c.skills)) {
            for (var i = 0; i < c.skills.length; i++) {
                var sk = c.skills[i];
                if (!sk) continue;
                var sn = String(sk.name || '');
                var sd = String(sk.description || '');
                if ((sn.indexOf('副') === 0 || sn.indexOf('仙鏡') !== -1) && hasTeisenKeywordInText(sn + ' ' + sd)) {
                    return true;
                }
            }
        }
        return false;
    }

    function formatMirrorLabelWithCost(inf, effRate) {
        if (!inf) return '';
        if (inf.type === 'teiren') {
            return (inf.label || '錬鏡') + ' ' + (Math.round(effRate * 10) / 10) + '%';
        }
        if (inf.type === 'meikyo' && Math.abs(effRate - SharedDB.safeNum(inf.rate, 80)) > 0.05) {
            return inf.label + '→' + (Math.round(effRate * 10) / 10) + '%';
        }
        return inf.label;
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

    function getSelfMirrorCopyRatio(skill) {
        return SharedDB.getMasterMirrorCopyRate(skill);
    }

    function getDefKakuseiMult(card) {
        return SharedDB.getKakuseiMultiplier(card);
    }

    function calcWeatherMultSafe(rawDesc, weatherObj, targetStat) {
        var cleaned = String(rawDesc || '')
            .replace(/（/g, ' ')
            .replace(/）/g, ' ')
            .replace(/\(/g, ' ')
            .replace(/\)/g, ' ');
        var clauses = cleaned.split(
            /[。\n\r]+|\s+(?=(?:晴天候|晴天|荒天|陰天|悪天候|雨天候|雨天|曇天候|曇天|雪天候|雪天|天候が|(?:[曇雨雪][、・\/／\s]+){1,2}[曇雨雪](?:天候|の時|時)|コスト|兵数|距離|武将|全武将|全兵))/
        );
        var isSun = (weatherObj === 'SUN');
        var isBad = (weatherObj === 'CLOUD' || weatherObj === 'RAIN' || weatherObj === 'SNOW');
        var bestMult = 1.0;

        for (var i = 0; i < clauses.length; i++) {
            var c = clauses[i].trim();
            if (!c) continue;

            if (!/([0-9\.]+)\s*倍/.test(c)) continue;

            var matchedWeather = false;
            if (isSun && /(?:晴天候|晴天|晴の時|天候が晴)/.test(c)) matchedWeather = true;
            if (isBad && /(?:荒天|陰天|悪天候|(?:[曇雨雪][、・\/／\s]+){1,2}[曇雨雪])/.test(c)) matchedWeather = true;
            if (weatherObj === 'RAIN' && /(?:雨天候|雨天|雨の時|天候が雨)/.test(c)) matchedWeather = true;
            if (weatherObj === 'CLOUD' && /(?:曇天候|曇天|曇の時|天候が曇)/.test(c)) matchedWeather = true;
            if (weatherObj === 'SNOW' && /(?:雪天候|雪天|雪の時|天候が雪)/.test(c)) matchedWeather = true;
            if (!matchedWeather) continue;

            var hasTarget = (c.indexOf(targetStat) !== -1) || (c.indexOf('効果') !== -1) || (c.indexOf('威力') !== -1);
            var hasOtherStat = /(?:移動速度|移速|討伐ゲージ|経験値|資源|知力)/.test(c) ||
                               (targetStat === '攻撃' && c.indexOf('防御') !== -1 && c.indexOf('攻撃') === -1) ||
                               (targetStat === '防御' && c.indexOf('攻撃') !== -1 && c.indexOf('防御') === -1);
            if (hasOtherStat && !hasTarget) continue;

            var reSpecific = new RegExp('(?:効果|威力|' + targetStat + '(?:力)?)[がはのを]?\\s*([0-9\\.]+)\\s*倍');
            var mMult = c.match(reSpecific);
            if (!mMult) {
                mMult = c.match(/(?:晴天候|晴天|荒天|陰天|悪天候|雨天候|雨天|曇天候|曇天|雪天候|雪天|(?:[曇雨雪][、・\/／\s]+){1,2}[曇雨雪])(?:天候)?[はの時に]?\s*([0-9\.]+)\s*倍/);
            }
            if (mMult) {
                var val = parseFloat(mMult[1]);
                if (!isNaN(val) && val > 1.0) {
                    bestMult = Math.max(bestMult, val);
                }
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
            normDesc.indexOf('所属拠点が同一') !== -1) {
            return false;
        }
        return /(?:自拠点の?全(?:ての)?兵|全拠点|全ての拠点|すべての拠点)/.test(normDesc);
    }

    function parseDefSkill(skill, targetTroopData, weatherObj) {
        var empty = { tMult: 0, gMult: 0, perSameCountryMult: 0, reqCountry: null, dmgReduce: 0, isPassive: false, isGuardDeck: false, mustBeSameBase: true, isDefSkill: false, isManualNaisei: false };
        if (!skill || typeof skill !== 'object') return empty;
        var name = String(skill.name || '').trim();
        var rawDesc = String(skill.description || '').trim();

        if (name.indexOf('覚:') === 0 || name.indexOf('副覚:') === 0 || name.indexOf('覚醒') !== -1) return empty;
        if (isDuelSkill(skill)) return empty;

        var cacheKey = name + '\x01' + rawDesc + '\x01' + targetTroopData.name + '\x01' + weatherObj;
        var cached = defSkillCache[cacheKey];
        if (cached) return cached;

        var normDesc = rawDesc.replace(/(\d),(\d{3})/g, '$1$2');
        var cleanDesc = stripSecondaryDamageClauses(normDesc);
        var full = (normDesc + ' ' + name).trim();
        var res = Object.assign({}, empty);
        if (!full) {
            defSkillCache[cacheKey] = res;
            return res;
        }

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

        var isAllBases = isAllBasesDefenseDesc(normDesc);
        res.mustBeSameBase = !isAllBases;

        if (name.indexOf('防:') === 0 || name.indexOf('副防:') === 0 || name.indexOf('攻防:') === 0 || name.indexOf('副攻防:') === 0 || name.indexOf('変:') === 0 || name.indexOf('副変:') === 0) {
            res.isDefSkill = true;
        } else if (cleanDesc.indexOf('防御力') !== -1 || cleanDesc.indexOf('受けるダメージを') !== -1) {
            res.isDefSkill = true;
        }

        if (!res.isDefSkill) {
            defSkillCache[cacheKey] = res;
            return res;
        }

        var wMult = calcWeatherMultSafe(cleanDesc, weatherObj, '防御');

        var mSameC = cleanDesc.match(/同一勢力\((魏|呉|蜀|他)\)の武将1枚につき([0-9\.]+)[%％]/);
        if (mSameC) {
            res.reqCountry = mSameC[1];
            res.perSameCountryMult = parseFloat(mSameC[2]) * wMult;
            res.mustBeSameBase = true;
            res.isManualNaisei = !res.isPassive;
            defSkillCache[cacheKey] = res;
            return res;
        }

        if (!res.isPassive) {
            res.isManualNaisei = true;
        }

        var mRed = cleanDesc.match(/受けるダメージを([0-9\.]+)[%％]軽減/);
        if (mRed) {
            res.dmgReduce = parseFloat(mRed[1]);
        }

        var generalWords = ['全兵士', '全ての兵士', 'すべての兵士', '兵士', '全軍', '全兵科', '全拠点', '全兵'];
        var troopWords = [targetTroopData.name, targetTroopData.base, targetTroopData.sub];
        if (targetTroopData.type === '天兵') troopWords.push('天兵', '天兵科');
        else if (targetTroopData.type === '鋭兵') troopWords.push('鋭兵', '鋭兵科');

        var isGeneralTroop = generalWords.some(function(w) { return cleanDesc.indexOf(w) !== -1; }) && cleanDesc.indexOf('兵士を除く') === -1;
        var isSpecificTroop = troopWords.some(function(w) { return cleanDesc.indexOf(w) !== -1; });
        var isTroopComp = isGeneralTroop || isSpecificTroop;
        if (isTroopComp && cleanDesc.indexOf('天兵を除く') !== -1 && targetTroopData.type === '天兵') {
            isTroopComp = false;
        }

        var otherSpecificWords = ['槍兵', '弓兵', '騎兵', '剣兵', '斧兵', '戦斧兵', '双兵', '双剣兵', '錘兵', '大錘兵'];
        var mentionsAnySpecific = otherSpecificWords.some(function(ow) { return cleanDesc.indexOf(ow) !== -1; });
        var hasAllTroopWord = ['全兵士', '全ての兵士', 'すべての兵士', '全軍', '全兵科', '全拠点', '全兵'].some(function(gw) { return cleanDesc.indexOf(gw) !== -1; });
        if (mentionsAnySpecific && !isSpecificTroop && !hasAllTroopWord) {
            defSkillCache[cacheKey] = res;
            return res;
        }

        var tMult = 0, gMult = 0;
        var mSepTr = cleanDesc.match(/(?:全兵士|全ての兵士|すべての兵士|兵士|全軍|全兵科|全拠点|全兵|[^\s、。]+兵)[^\n。]*?防御(?:力)?(?:全て)?[がをのは]?\s*([0-9\.]+)[%％]/);
        var mSepGen = cleanDesc.match(/(?:所属拠点が同一の武将|全武将|[^\s、。・]*?科武将|武将)[^\n。]*?防御(?:力)?(?:全て)?[がをのは]?\s*([0-9\.]+)[%％]/);
        var mBoth = cleanDesc.match(/(?:全兵士|全ての兵士|すべての兵士|兵士|全軍|全兵科|全拠点|全兵|[^\s、。]+兵)[、，・,\/\s]+(?:[^\s、。]+科)?武将.*?防御(?:力)?(?:全て)?[がをのは]?\s*([0-9\.]+)[%％]\s*(?:上昇|増加|増)/);

        if (mBoth && isTroopComp) {
            tMult = floatVal(mBoth[1]);
            gMult = tMult;
        } else {
            if (isTroopComp && mSepTr) {
                tMult = floatVal(mSepTr[1]);
            }
            if (mSepGen) {
                gMult = floatVal(mSepGen[1]);
            }
            if (tMult <= 0 && gMult <= 0 && isTroopComp) {
                var mTr = cleanDesc.match(/防御(?:力)?(?:全て)?[がをのは]?\s*([0-9\.]+)[%％]\s*(?:上昇|増加|増)/);
                if (mTr) {
                    tMult = floatVal(mTr[1]);
                    if (cleanDesc.indexOf('武将') !== -1) gMult = tMult;
                }
            }
        }

        if (tMult > 0 && gMult > 0) {
            gMult = Math.max(tMult, gMult);
        }

        var mExtra = cleanDesc.match(/更に(?:(?:攻撃(?:力)?[と・、,\/])?防御(?:力)?(?:[と・、,\/](?:攻撃(?:力)?|移動速度|移速))*\s*[がをのは]?)?\s*([0-9\.]+)[%％]/);
        if (mExtra) {
            var extraV = floatVal(mExtra[1]);
            var okWeather = true;
            if ((cleanDesc.indexOf('晴天候') !== -1 || cleanDesc.indexOf('晴天') !== -1) && weatherObj !== 'SUN') okWeather = false;
            if ((cleanDesc.indexOf('曇') !== -1 || cleanDesc.indexOf('雨') !== -1 || cleanDesc.indexOf('雪') !== -1 || cleanDesc.indexOf('荒天') !== -1 || cleanDesc.indexOf('陰天') !== -1 || cleanDesc.indexOf('悪天候') !== -1) && ['CLOUD', 'RAIN', 'SNOW'].indexOf(weatherObj) === -1) okWeather = false;
            if (okWeather) {
                if (tDefCondition(tMult)) tMult += extraV;
                if (tDefCondition(gMult)) gMult += extraV;
            }
        }

        res.tMult = tMult * wMult;
        res.gMult = gMult * wMult;
        defSkillCache[cacheKey] = res;
        return res;
    }

    function tDefCondition(v) {
        return v > 0;
    }

    // =========================================================================
    // 一般武将を副将にセットした時の第1スキル評価
    // 1. 内政官枠主将(masterRole === 'active')には、パッシブだけでなく手動防御内政スキル（聖壁・守令等）も同時発動可能として採用
    // 2. 副将時は覚醒無効（覚:）のため、覚醒対象スキルなら覚醒倍率（3〜4倍）で割り戻す
    // 3. 一般副将自身のスキル効果（自身のコスト基準値）にレアリティ別発動倍率（SL80%/L70%/UR60%/SR50%/R40%）を適用
    // =========================================================================
    function buildDefGeneralAdjutantCand(gCard, masterRole, targetTroopData, weatherObj, isExactDefendedBaseSlot) {
        if (!gCard || SharedDB.isHaBusho(gCard) || SharedDB.isMirrorCard(gCard.name)) return null;
        var skills = gCard.skills || [];
        if (skills.length === 0 || !skills[0]) return null;
        var s0 = skills[0];
        var sName = String(s0.name || '').trim();
        if (!sName || sName.indexOf('覚:') === 0 || sName.indexOf('副覚:') === 0 || isDuelSkill(s0)) return null;

        if (sName.indexOf('攻:') === 0 || sName.indexOf('副攻:') === 0) return null;

        var adjRatio = getGeneralAdjutantRarityRatio(gCard.rarity);
        var p0 = parseDefSkill(s0, targetTroopData, weatherObj);
        if (!p0.isDefSkill || p0.tMult <= 0) return null;

        if (masterRole === 'active') {
            // 内政官枠の主将には、パッシブスキルまたは手動防御内政スキル（防:/変:）が有効
            if (!p0.isPassive && !p0.isManualNaisei) return null;
            if (!p0.isPassive && (sName.indexOf('攻防:') === 0 || sName.indexOf('副攻防:') === 0)) return null;
        } else if (masterRole === 'guard') {
            if (!p0.isPassive || !p0.isGuardDeck) return null;
        } else {
            if (!p0.isPassive) return null;
        }

        if (!isExactDefendedBaseSlot && p0.mustBeSameBase) return null;

        var rawTVal = SharedDB.safeNum(p0.tMult, 0);
        var rawGVal = SharedDB.safeNum(p0.gMult, 0);

        // 副将時は覚醒無効のため、第1スキルが覚醒対象なら覚醒倍率（3〜4倍）で割って素の値に戻す
        var awakeInfo = SharedDB.getAwakeningInfo(gCard);
        if (awakeInfo.hasAwakening && awakeInfo.isFirstSkillTarget && awakeInfo.multiplier > 1.0) {
            rawTVal = rawTVal / awakeInfo.multiplier;
            rawGVal = rawGVal / awakeInfo.multiplier;
        }

        // 一般副将自身のスキルは副将自身のコスト値（説明文記載値）× レアリティ発動倍率
        var tVal = rawTVal * adjRatio;
        var gVal = rawGVal * adjRatio;
        if (tVal <= 0) return null;

        var st = SharedDB.getAdjutantStatusEffect(gCard, null);
        var cleanSName = sName.replace(/^(?:攻防|攻|防|変|副攻|副防|副変):/, '').replace(/LV[0-9]+$/i, '');
        var pctTag = Math.round(adjRatio * 100) + '%';
        var badge = '[副' + pctTag + ']' + cleanSName + ' 防+' + SharedDB.formatBuffNum(tVal) + '%';

        return {
            card: gCard,
            uniqueId: gCard.uniqueId,
            cardNo: getNormalizedBushoNo(gCard) || gCard.cardNo,
            name: gCard.name || '副将',
            imageSrc: gCard.imageSrc || '',
            rarity: String(gCard.rarity || 'R').toUpperCase(),
            cost: SharedDB.safeNum(gCard.cost, 0),
            baseDefense: SharedDB.safeNum(gCard.baseDefense !== undefined ? gCard.baseDefense : gCard.defense, 0),
            baseDefenseDetails: gCard.baseDefenseDetails || gCard.defenseDetails || null,
            defBonus: SharedDB.safeNum(st && st.defBonus, 0),
            genTMult: tVal,
            genGMult: gVal,
            label: badge,
            isGeneralSkill: true,
            genStats: { defT: tVal, defG: gVal }
        };
    }

    function evaluateCardDef(card, targetTroopData, weatherObj, excludeSubSkills) {
        var empty = {
            tMult: 0, gMult: 0,
            passiveTMult: 0, passiveGMult: 0, passivePerCountryMult: 0, passiveDmgReduce: 0,
            activeTMult: 0, activeGMult: 0, activePerCountryMult: 0, activeDmgReduce: 0,
            firstTMult: 0, firstGMult: 0,
            perSameCountryMult: 0, reqCountry: null, dmgReduce: 0,
            isManualNaisei: false, hasManualNaisei: false, isPassive: false, isGuard: false, mustBeSameBase: true
        };
        var skills = (card && card.skills) || [];
        if (skills.length === 0) return empty;

        var firstSkill = skills[0];
        var p0 = parseDefSkill(firstSkill, targetTroopData, weatherObj);
        if (!p0.isDefSkill) return empty;

        var passiveTMult = 0, passiveGMult = 0;
        var passivePerCountry = 0, reqCountry = p0.reqCountry;
        var passiveDmgReduce = 0;
        var activeMirrorTMult = 0, activeMirrorGMult = 0, activeMirrorPerCountry = 0;
        var activeCandidates = [];
        var isGuardCard = p0.isGuardDeck;
        var mustBeSameBaseCard = Boolean(p0.mustBeSameBase);
        var hasAnyPassive = false;
        var isHa = SharedDB.isHaBusho(card);
        var hasFukushoArr = Array.isArray(card.fukusho) && card.fukusho.length > 0;
        var shouldStripAdjSkills = Boolean(excludeSubSkills || hasFukushoArr);
        var kMultSelf = getDefKakuseiMult(card);

        for (var idx = 0; idx < skills.length; idx++) {
            var s = skills[idx];
            if (!s || typeof s !== 'object') continue;
            var sName = String(s.name || '').trim();

            if (sName.indexOf('覚:') === 0 || sName.indexOf('副覚:') === 0 || sName.indexOf('覚醒') !== -1) continue;
            if (isDuelSkill(s)) continue;

            var isFromAdj = (sName.indexOf('副:') === 0 || sName.indexOf('副変:') === 0 || sName.indexOf('副攻:') === 0 || sName.indexOf('副防:') === 0 || sName.indexOf('副ﾃﾞｭｴﾙ:') === 0);
            if (shouldStripAdjSkills && !isHa && isFromAdj) continue;

            var parsed = parseDefSkill(s, targetTroopData, weatherObj);

            var isSelfMirror = (idx > 0) && !isFromAdj && (
                sName.indexOf('変:') === 0 ||
                sName.indexOf('主将の') !== -1 ||
                sName.indexOf('明鑑') !== -1 ||
                sName.indexOf('王春の') !== -1 ||
                (sName.indexOf('鏡') !== -1 && sName.indexOf('副将') === -1) ||
                (sName.indexOf('鑑') !== -1 && sName.indexOf('副将') === -1) ||
                (isHa && sName.indexOf('副変:') === 0)
            );

            if (isSelfMirror) {
                var mirT = 0, mirG = 0, mirPerC = 0;
                if (parsed.tMult <= 0 && parsed.gMult <= 0 && parsed.perSameCountryMult <= 0 && (p0.tMult > 0 || p0.gMult > 0 || p0.perSameCountryMult > 0)) {
                    var rate = getSelfMirrorCopyRatio(s);
                    mirT = (p0.tMult / kMultSelf) * rate;
                    mirG = (p0.gMult / kMultSelf) * rate;
                    mirPerC = (p0.perSameCountryMult / kMultSelf) * rate;
                } else {
                    mirT = parsed.tMult;
                    mirG = parsed.gMult;
                    mirPerC = parsed.perSameCountryMult;
                }
                if (p0.isPassive) {
                    hasAnyPassive = true;
                    passiveTMult += mirT;
                    passiveGMult += mirG;
                    passivePerCountry += mirPerC;
                } else {
                    activeMirrorTMult += mirT;
                    activeMirrorGMult += mirG;
                    activeMirrorPerCountry += mirPerC;
                }
                if (p0.mustBeSameBase || parsed.mustBeSameBase) mustBeSameBaseCard = true;
                continue;
            }

            if (parsed.tMult > 0 || parsed.gMult > 0 || parsed.perSameCountryMult > 0 || parsed.dmgReduce > 0) {
                if (parsed.isGuardDeck) isGuardCard = true;
                if (parsed.reqCountry) reqCountry = parsed.reqCountry;
                if (parsed.isPassive || isFromAdj) {
                    if (!isFromAdj || parsed.isPassive) {
                        hasAnyPassive = true;
                        passiveTMult += parsed.tMult;
                        passiveGMult += parsed.gMult;
                        passivePerCountry += parsed.perSameCountryMult;
                        passiveDmgReduce += parsed.dmgReduce;
                        if (parsed.mustBeSameBase) mustBeSameBaseCard = true;
                    }
                } else {
                    activeCandidates.push(parsed);
                }
            }
        }

        var activeTMult = 0, activeGMult = 0;
        var activePerCountry = 0, activeDmgReduce = 0;
        var hasManualNaisei = false;

        if (activeCandidates.length > 0) {
            hasManualNaisei = true;
            if (isHa) {
                for (var ai = 0; ai < activeCandidates.length; ai++) {
                    var ac = activeCandidates[ai];
                    activeTMult += ac.tMult;
                    activeGMult += ac.gMult;
                    activePerCountry += ac.perSameCountryMult;
                    activeDmgReduce += ac.dmgReduce;
                    if (ac.mustBeSameBase) mustBeSameBaseCard = true;
                }
            } else {
                activeCandidates.sort(function(a, b) {
                    var scA = a.tMult * 100 + a.gMult + a.perSameCountryMult * 500 + a.dmgReduce * 1000;
                    var scB = b.tMult * 100 + b.gMult + b.perSameCountryMult * 500 + b.dmgReduce * 1000;
                    return scB - scA;
                });
                var topAc = activeCandidates[0];
                activeTMult = topAc.tMult;
                activeGMult = topAc.gMult;
                activePerCountry = topAc.perSameCountryMult;
                activeDmgReduce = topAc.dmgReduce;
                if (topAc.mustBeSameBase) mustBeSameBaseCard = true;
            }
        }

        activeTMult += activeMirrorTMult;
        activeGMult += activeMirrorGMult;
        activePerCountry += activeMirrorPerCountry;

        var tMultTotal = passiveTMult + activeTMult;
        var gMultTotal = passiveGMult + activeGMult;
        var perCountryTotal = passivePerCountry + activePerCountry;
        var dmgReduceTotal = passiveDmgReduce + activeDmgReduce;

        if (tMultTotal <= 0 && gMultTotal <= 0 && perCountryTotal <= 0 && dmgReduceTotal <= 0) return empty;

        return {
            tMult: tMultTotal,
            gMult: gMultTotal,
            passiveTMult: passiveTMult,
            passiveGMult: passiveGMult,
            passivePerCountryMult: passivePerCountry,
            passiveDmgReduce: passiveDmgReduce,
            activeTMult: activeTMult,
            activeGMult: activeGMult,
            activePerCountryMult: activePerCountry,
            activeDmgReduce: activeDmgReduce,
            firstTMult: p0.tMult > 0 ? p0.tMult : activeTMult,
            firstGMult: p0.gMult > 0 ? p0.gMult : activeGMult,
            perSameCountryMult: perCountryTotal,
            reqCountry: reqCountry,
            dmgReduce: dmgReduceTotal,
            isManualNaisei: hasManualNaisei && !hasAnyPassive,
            hasManualNaisei: hasManualNaisei,
            isPassive: hasAnyPassive,
            isGuard: isGuardCard,
            mustBeSameBase: mustBeSameBaseCard
        };
    }

    function getBestWeatherForCardDef(card, targetTroopData, excludeSubSkills) {
        var weathers = ['SUN', 'CLOUD', 'RAIN', 'SNOW'];
        var bestW = 'SUN';
        var maxEval = null;
        var maxScore = -1;
        for (var i = 0; i < weathers.length; i++) {
            var w = weathers[i];
            var ev = evaluateCardDef(card, targetTroopData, w, excludeSubSkills);
            var sc = ev.tMult * 100 + ev.perSameCountryMult * 500 + ev.dmgReduce * 1000;
            if (sc > maxScore) {
                maxScore = sc;
                maxEval = ev;
                bestW = w;
            }
        }
        return { bestWeather: bestW, eval: maxEval };
    }

    function countMatchingCountryCards(deckItems, reqCountry) {
        if (!reqCountry || !Array.isArray(deckItems)) return 0;
        var cnt = 0;
        for (var i = 0; i < deckItems.length; i++) {
            var it = deckItems[i];
            var c = it && it.card;
            if (!c) continue;
            var cCountry = normalizeCountryForMatch(c.country);
            var reqNorm = normalizeCountryForMatch(reqCountry);
            var isHa = SharedDB.isHaBusho(c) || (cCountry === '覇');
            if (isHa || cCountry === reqNorm) {
                cnt++;
            }
        }
        return cnt;
    }

    function solveDeckKnapsackWithNaiseiLimits(costLimit, maxNaiseiSlots, maxBoundNaiseiSlots, candidates) {
        var maxW = Math.max(0, Math.round(costLimit * 2));
        var maxN = Math.max(0, maxNaiseiSlots);
        var maxB = Math.max(0, maxBoundNaiseiSlots);
        var NEG = -1e15;

        var dp = new Array(maxW + 1);
        var pick = new Array(maxW + 1);
        for (var w = 0; w <= maxW; w++) {
            dp[w] = new Array(maxN + 1);
            pick[w] = new Array(maxN + 1);
            for (var n = 0; n <= maxN; n++) {
                dp[w][n] = new Array(maxB + 1);
                pick[w][n] = new Array(maxB + 1);
                for (var b = 0; b <= maxB; b++) {
                    dp[w][n][b] = NEG;
                    pick[w][n][b] = [];
                }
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
                            var candVal = prev + SharedDB.safeNum(it.tMult, 0);
                            if (candVal > dp[c][n][b]) {
                                dp[c][n][b] = candVal;
                                pick[c][n][b] = pick[c - iw][n - dn][b - db].concat([it]);
                            }
                        }
                    }
                }
            }
        }

        var bestVal = -1;
        var bestPicked = [];
        for (var c2 = 0; c2 <= maxW; c2++) {
            for (var n2 = 0; n2 <= maxN; n2++) {
                for (var b2 = 0; b2 <= maxB; b2++) {
                    if (dp[c2][n2][b2] > bestVal) {
                        bestVal = dp[c2][n2][b2];
                        bestPicked = pick[c2][n2][b2];
                    }
                }
            }
        }
        return bestPicked;
    }

    function compute8TroopBreakdown(troop8Info, finalTroopMult, finalGenMult, defenderBaseDefSum, elevationMult, buff10Mult, defenderBaseDef7Map) {
        var troopMultFactor = (1 + SharedDB.safeNum(finalTroopMult, 0) / 100) * SharedDB.safeNum(elevationMult, 1.0) * SharedDB.safeNum(buff10Mult, 1.0);
        var genMultFactor = (1 + SharedDB.safeNum(finalGenMult, 0) / 100) * SharedDB.safeNum(elevationMult, 1.0) * SharedDB.safeNum(buff10Mult, 1.0);
        var genDef = Math.floor(SharedDB.safeNum(defenderBaseDefSum, 0) * genMultFactor);

        var totalTroopDef = 0;
        var breakdown = [];
        for (var i = 0; i < troop8Info.items.length; i++) {
            var item = troop8Info.items[i];
            var singleDef = Math.floor(item.baseDefense * item.count * troopMultFactor);
            totalTroopDef += singleDef;
            breakdown.push({
                id: item.id,
                name: item.name,
                tier: item.tier,
                count: item.count,
                baseDefense: item.baseDefense,
                defs: item.defs,
                totalDefense: singleDef
            });
        }

        var def7Map = Object.create(null);
        var def7List = [];
        for (var ci = 0; ci < DEF_COLUMNS.length; ci++) {
            var col = DEF_COLUMNS[ci];
            var colTroopSum = 0;
            for (var ti = 0; ti < troop8Info.items.length; ti++) {
                var trItem = troop8Info.items[ti];
                var colBase = SharedDB.safeNum(trItem.defs && trItem.defs[col], 0);
                colTroopSum += Math.floor(colBase * trItem.count * troopMultFactor);
            }
            var colGenBase = (defenderBaseDef7Map && defenderBaseDef7Map[col] !== undefined)
                ? SharedDB.safeNum(defenderBaseDef7Map[col], 0)
                : SharedDB.safeNum(defenderBaseDefSum, 0);
            var colGenDef = Math.floor(colGenBase * genMultFactor);
            var colTotal = colTroopSum + colGenDef;
            def7Map[col] = colTotal;
            def7List.push({
                key: col,
                label: col + '防御力',
                troopDefense: colTroopSum,
                genDefense: colGenDef,
                totalDefense: colTotal
            });
        }

        return {
            totalTroopDef: totalTroopDef,
            genDef: genDef,
            breakdown: breakdown,
            def7Map: def7Map,
            def7List: def7List
        };
    }

    function fastUpdateDefMultiplier() {
        ensure8TroopInputsUI();
        if (!currentDefSetup) { run(false); return; }
        var buff10Mult = isDefBuff10 ? 1.1 : 1.0;
        var elevationMult = getElevationMultiplier();
        var elGo = document.getElementById('optDefGoBuff');
        var goBuff = isDefGoEnabled ? SharedDB.safeNum(elGo && elGo.value, defGoBuffValue) : 0;

        var troop8Info = read8TroopCounts();
        currentDefSetup.troop8Items = troop8Info.items;
        currentDefSetup.troopCount = troop8Info.totalCount;
        currentDefSetup.enemyDefType = troop8Info.enemyDefType;
        currentDefSetup.targetTroopData = troop8Info.representativeTroopData;

        currentDefSetup.buff10Multiplier = buff10Mult;
        currentDefSetup.elevation = defElevation;
        currentDefSetup.elevationMultiplier = elevationMult;
        currentDefSetup.goBuff = goBuff;

        var finalTroopMult = currentDefSetup.pureTroopMult + goBuff;
        var finalGenMult = currentDefSetup.pureGenMult + goBuff;

        var b8 = compute8TroopBreakdown(
            troop8Info,
            finalTroopMult,
            finalGenMult,
            currentDefSetup.totalDefenderBaseDef,
            elevationMult,
            buff10Mult,
            currentDefSetup.defenderBaseDef7Map
        );
        var troopDef = b8.totalTroopDef;
        var genDef = b8.genDef;
        var baseTotalDef = Math.floor(troopDef / Math.max(1e-9, elevationMult * buff10Mult)) + Math.floor(currentDefSetup.totalDefenderBaseDef * (1 + finalGenMult / 100));
        var finalTotalDef = troopDef + genDef;

        currentDefSetup.troop8Breakdown = b8.breakdown;
        currentDefSetup.def7Map = b8.def7Map;
        currentDefSetup.def7List = b8.def7List;
        currentDefSetup.troopDefense = troopDef;
        currentDefSetup.genDefense = genDef;
        currentDefSetup.finalTroopMult = finalTroopMult;
        currentDefSetup.finalGenMult = finalGenMult;
        currentDefSetup.baseTotalDefense = baseTotalDef;
        currentDefSetup.finalTotalDefense = finalTotalDef;
        render(currentDefSetup);
    }

    function run(shouldAutoWeather) {
        try {
            ensure8TroopInputsUI();
            var uCards = AppCards.userCards;
            if (!uCards || uCards.length === 0) return;
            AppCards.setStatusLog("兵士防御最適化計算中... (" + uCards.length + "枚)");

            var elTargetBase = document.getElementById('defTargetBase');
            var elCost = document.getElementById('defCostDist');
            var elHonkyoSlots = document.getElementById('defHonkyoNaiseiSlots');
            var elKyotenSlots = document.getElementById('defKyotenNaiseiSlots');
            if (!elTargetBase || !elCost) return;

            var troop8Info = read8TroopCounts();
            var targetTroopData = troop8Info.representativeTroopData;
            var troopCount = troop8Info.totalCount;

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
            var rawMirrorPool = unifiedPools.mirrorPool;
            var allGeneralPool = unifiedPools.generalPool;

            var allMirrorPool = [];
            var seenMirrorKeys = new Set();
            rawMirrorPool.forEach(function(m) {
                if (!m) return;
                var mUid = String(m.uniqueId || '');
                var mNo = getNormalizedBushoNo(m);
                if ((mUid && seenMirrorKeys.has('ID:' + mUid)) || (mNo && seenMirrorKeys.has('NO:' + mNo))) {
                    return;
                }
                if (mUid) seenMirrorKeys.add('ID:' + mUid);
                if (mNo) seenMirrorKeys.add('NO:' + mNo);
                allMirrorPool.push(Object.assign({}, m, {
                    uniqueId: mUid,
                    cardNo: mNo || String(m.cardNo || '')
                }));
            });

            var defProbeCache = Object.create(null);
            validCards.forEach(function(c) {
                defProbeCache[c.uniqueId] = getBestWeatherForCardDef(c, targetTroopData, true);
            });

            var effectiveCostMap = Object.create(null);
            var preTeisenAssignedMap = Object.create(null);
            var usedTeisenCardIds = new Set();
            var usedTeisenCardNos = new Set();

            validCards.forEach(function(c) {
                var baseC = SharedDB.safeNum(c.originalCost !== undefined ? c.originalCost : c.cost, 4.5);
                effectiveCostMap[c.uniqueId] = baseC;
            });

            if (defAdjutantMode === 'CURRENT') {
                validCards.forEach(function(c) {
                    if (cardHasEquippedTeisen(c)) {
                        effectiveCostMap[c.uniqueId] = 1.0;
                    }
                });
            } else {
                var allTeisenMirrors = allMirrorPool.filter(isTeisenMirrorItem);

                if (defAdjutantMode === 'FILL_EMPTY') {
                    validCards.forEach(function(c) {
                        if (cardHasEquippedTeisen(c)) {
                            effectiveCostMap[c.uniqueId] = 1.0;
                            if (Array.isArray(c.fukusho)) {
                                c.fukusho.forEach(function(fk) {
                                    if (fk && isTeisenAdjutantObject(fk)) {
                                        if (fk.uniqueId) usedTeisenCardIds.add(String(fk.uniqueId));
                                        var fkNoT = getNormalizedBushoNo(fk);
                                        if (fkNoT) usedTeisenCardNos.add(fkNoT);
                                    }
                                });
                            }
                        }
                    });
                }

                var unequippedTeisen = allTeisenMirrors.filter(function(m) {
                    var mNoT = getNormalizedBushoNo(m);
                    return !usedTeisenCardIds.has(String(m.uniqueId)) && (!mNoT || !usedTeisenCardNos.has(mNoT));
                });

                if (unequippedTeisen.length > 0) {
                    var minTeisenCost = unequippedTeisen.reduce(function(mn, m) {
                        var tc = SharedDB.safeNum((m.card && m.card.cost) !== undefined ? m.card.cost : m.cost, 4.0);
                        return Math.min(mn, tc);
                    }, 4.0);

                    var boundNaiseiOnlyIds = new Set();
                    var bestBoundNaiseiId = null;
                    var bestBoundNaiseiVal = -1;
                    validCards.forEach(function(c) {
                        var dp = defProbeCache[c.uniqueId];
                        var ev = dp && dp.eval;
                        if (ev && ev.hasManualNaisei && ev.mustBeSameBase && !ev.isPassive) {
                            boundNaiseiOnlyIds.add(c.uniqueId);
                            var bv = SharedDB.safeNum(ev.activeTMult, 0) + SharedDB.safeNum(ev.activePerCountryMult, 0) * 4;
                            if (bv > bestBoundNaiseiVal) {
                                bestBoundNaiseiVal = bv;
                                bestBoundNaiseiId = c.uniqueId;
                            }
                        }
                    });

                    var teisenCandidateList = validCards.filter(function(c) {
                        if (effectiveCostMap[c.uniqueId] <= 1.0 + 1e-6) return false;
                        var origC = SharedDB.safeNum(c.originalCost !== undefined ? c.originalCost : c.cost, 4.5);
                        var maxFk = SharedDB.safeNum(c.maxFukushoCost, 0);
                        if (SharedDB.isHaBusho(c) || String(c.rarity || '').toUpperCase() !== 'SL' || origC <= 1.0 + 1e-6 || maxFk < minTeisenCost - 1e-6) {
                            return false;
                        }
                        if (boundNaiseiOnlyIds.has(c.uniqueId) && c.uniqueId !== bestBoundNaiseiId) {
                            return false;
                        }
                        var dp = defProbeCache[c.uniqueId];
                        var ev = dp && dp.eval;
                        return Boolean(ev && (ev.tMult > 0 || ev.perSameCountryMult > 0 || ev.dmgReduce > 0));
                    });

                    teisenCandidateList.sort(function(a, b) {
                        var eqA = cardHasEquippedTeisen(a) ? 1 : 0;
                        var eqB = cardHasEquippedTeisen(b) ? 1 : 0;
                        if (eqB !== eqA) return eqB - eqA;

                        var origA = SharedDB.safeNum(a.originalCost !== undefined ? a.originalCost : a.cost, 4.5);
                        var origB = SharedDB.safeNum(b.originalCost !== undefined ? b.originalCost : b.cost, 4.5);
                        if (Math.abs(origB - origA) > 1e-6) return origB - origA;

                        var evA = defProbeCache[a.uniqueId] && defProbeCache[a.uniqueId].eval;
                        var evB = defProbeCache[b.uniqueId] && defProbeCache[b.uniqueId].eval;
                        var vA = SharedDB.safeNum(evA && evA.tMult, 0);
                        var vB = SharedDB.safeNum(evB && evB.tMult, 0);
                        return vB - vA;
                    });

                    for (var ci = 0; ci < teisenCandidateList.length && unequippedTeisen.length > 0; ci++) {
                        var tgtCard = teisenCandidateList[ci];
                        var maxFkC = SharedDB.safeNum(tgtCard.maxFukushoCost, 0);
                        var tFk = null;
                        for (var ti = 0; ti < unequippedTeisen.length; ti++) {
                            var candT = unequippedTeisen[ti];
                            if (!isAdjutantRarityAllowed(tgtCard, candT)) continue;
                            if (!isAdjutantAllowedByNameAndNo(tgtCard, [], candT)) continue;
                            var tc = SharedDB.safeNum((candT.card && candT.card.cost) !== undefined ? candT.card.cost : candT.cost, 4.0);
                            if (tc <= maxFkC + 1e-6) {
                                tFk = candT;
                                unequippedTeisen.splice(ti, 1);
                                break;
                            }
                        }
                        if (tFk) {
                            preTeisenAssignedMap[tgtCard.uniqueId] = tFk;
                            usedTeisenCardIds.add(String(tFk.uniqueId));
                            var tNoPicked = getNormalizedBushoNo(tFk);
                            if (tNoPicked) usedTeisenCardNos.add(tNoPicked);
                            effectiveCostMap[tgtCard.uniqueId] = 1.0;
                        }
                    }
                }
            }

            var preExistingAdjTMap = Object.create(null);
            if (!isReassignMode) {
                validCards.forEach(function(c) {
                    preExistingAdjTMap[String(c.uniqueId)] = 0;
                    if (SharedDB.isHaBusho(c) || !Array.isArray(c.fukusho) || c.fukusho.length === 0) return;
                    var dpC = defProbeCache[c.uniqueId];
                    var evC = dpC && dpC.eval;
                    var isGuardRoleC = Boolean(evC && evC.isGuard);
                    var isActiveNaiseiRoleC = Boolean(evC && evC.hasManualNaisei);
                    var masterRoleC = isActiveNaiseiRoleC ? 'active' : (isGuardRoleC ? 'guard' : 'passive');
                    var firstTValC = getMasterCopyUnitValue(c, evC);
                    var cOrigCost = SharedDB.safeNum(c.originalCost !== undefined ? c.originalCost : c.cost, 4.5);
                    var cCurCost = SharedDB.safeNum(effectiveCostMap[c.uniqueId] !== undefined ? effectiveCostMap[c.uniqueId] : c.cost, cOrigCost);
                    var maxFkC = SharedDB.safeNum(c.maxFukushoCost, cCurCost);
                    var usedExCost = 0;
                    var placedEx = [];
                    var bestWC = (dpC && dpC.bestWeather) || 'SUN';

                    c.fukusho.forEach(function(rawFk) {
                        if (!isAdjutantRarityAllowed(c, rawFk)) return;
                        if (!isAdjutantAllowedByNameAndNo(c, placedEx, rawFk)) return;
                        var fkCostEx = SharedDB.safeNum((rawFk.card && rawFk.card.cost) !== undefined ? rawFk.card.cost : rawFk.cost, 0);
                        if (!canPlaceAdjutantOnMaster(cCurCost, usedExCost, maxFkC, fkCostEx)) return;
                        usedExCost += fkCostEx;
                        placedEx.push(rawFk);

                        var inf = getMirrorInfoWithTeiren(rawFk);
                        var isTeisenFk = isTeisenAdjutantObject(rawFk);
                        if (inf || isTeisenFk) {
                            var rate = resolveAdjutantCopyRate(c, rawFk, inf);
                            preExistingAdjTMap[String(c.uniqueId)] += firstTValC * (rate / 100);
                        } else {
                            var gCand = buildDefGeneralAdjutantCand(rawFk, masterRoleC, targetTroopData, bestWC, true);
                            if (gCand) {
                                preExistingAdjTMap[String(c.uniqueId)] += SharedDB.safeNum(gCand.genTMult, 0);
                            }
                        }
                    });
                });
            }

            var estimatedTotalWithAdjMap = Object.create(null);
            var troopDefWeightEst = Math.max(1000, (targetTroopData.defense * Math.max(1, troopCount)) / 100);
            validCards.forEach(function(c) {
                var dpE = defProbeCache[c.uniqueId];
                var evE = dpE && dpE.eval;
                if (!evE) {
                    estimatedTotalWithAdjMap[c.uniqueId] = 0;
                    return;
                }
                var baseVal = evE.hasManualNaisei
                    ? (SharedDB.safeNum(evE.activeTMult, 0) + SharedDB.safeNum(evE.activePerCountryMult, 0) * 4 + SharedDB.safeNum(evE.activeDmgReduce, 0) * 15)
                    : (SharedDB.safeNum(evE.passiveTMult, 0) + SharedDB.safeNum(evE.passivePerCountryMult, 0) * 4 + SharedDB.safeNum(evE.passiveDmgReduce, 0) * 15);
                var adjEst = 0;
                if (isReassignMode && !SharedDB.isHaBusho(c) && SharedDB.safeNum(c.maxFukushoCost, 0) > 0) {
                    var copyUnitE = getMasterCopyUnitValue(c, evE);
                    var comboE = SharedDB.findBestAdjutantCombo(c, allMirrorPool, [], 0, {
                        baseCopyT: copyUnitE,
                        baseCopyG: SharedDB.safeNum(evE.firstGMult, 0),
                        wTroop: troopDefWeightEst,
                        wGen: SharedDB.safeNum(c.baseDefense !== undefined ? c.baseDefense : c.defense, 1000) / 100,
                        wDef: 50,
                        generalPool: []
                    });
                    comboE.forEach(function(ch) {
                        var cRateE = resolveAdjutantCopyRate(c, ch, ch.info);
                        adjEst += copyUnitE * (SharedDB.safeNum(cRateE, 0) / 100);
                    });
                } else if (!isReassignMode) {
                    adjEst = SharedDB.safeNum(preExistingAdjTMap[String(c.uniqueId)], 0);
                }
                estimatedTotalWithAdjMap[c.uniqueId] = baseVal + adjEst;
            });

            var frontGlobalPool = [];
            var frontBoundPool = [];
            var guardBoundPool = [];
            var guardGlobalPool = [];
            var nanbanPassivePool = [];

            for (var i = 0; i < validCards.length; i++) {
                var c = validCards[i];
                if (usedTeisenCardIds.has(String(c.uniqueId))) continue;
                var bestEv = defProbeCache[c.uniqueId] || getBestWeatherForCardDef(c, targetTroopData, true);
                var ev = bestEv.eval;
                if (!ev || (ev.tMult <= 0 && ev.gMult <= 0 && ev.perSameCountryMult <= 0 && ev.dmgReduce <= 0)) continue;

                var effCost = effectiveCostMap[c.uniqueId];
                var pT = SharedDB.safeNum(ev.passiveTMult !== undefined ? ev.passiveTMult : (ev.isPassive ? ev.tMult : 0), 0);
                var pG = SharedDB.safeNum(ev.passiveGMult !== undefined ? ev.passiveGMult : (ev.isPassive ? ev.gMult : 0), 0);
                var pSame = SharedDB.safeNum(ev.passivePerCountryMult !== undefined ? ev.passivePerCountryMult : (ev.isPassive ? ev.perSameCountryMult : 0), 0);
                var pRed = SharedDB.safeNum(ev.passiveDmgReduce !== undefined ? ev.passiveDmgReduce : (ev.isPassive ? ev.dmgReduce : 0), 0);

                var aT = SharedDB.safeNum(ev.activeTMult, 0);
                var aG = SharedDB.safeNum(ev.activeGMult, 0);
                var aSame = SharedDB.safeNum(ev.activePerCountryMult, 0);
                var aRed = SharedDB.safeNum(ev.activeDmgReduce, 0);

                var baseItem = {
                    card: c,
                    effectiveCost: effCost,
                    cost: effCost,
                    firstTMult: ev.firstTMult,
                    firstGMult: ev.firstGMult,
                    perSameCountryMult: ev.perSameCountryMult,
                    reqCountry: ev.reqCountry,
                    dmgReduce: ev.dmgReduce,
                    isBound: ev.mustBeSameBase,
                    isPassive: ev.isPassive,
                    isGuard: ev.isGuard,
                    hasManualNaisei: Boolean(ev.hasManualNaisei),
                    weather: bestEv.bestWeather
                };

                var passiveAdjEst = isReassignMode
                    ? Math.max(0, SharedDB.safeNum(estimatedTotalWithAdjMap[c.uniqueId], pT) - pT)
                    : SharedDB.safeNum(preExistingAdjTMap[String(c.uniqueId)], 0);

                if (ev.isPassive && !ev.isGuard && (pT > 0 || pSame > 0 || pRed > 0)) {
                    var pVal = pT + (pSame * 4) + (pRed * 15) + passiveAdjEst;
                    nanbanPassivePool.push(Object.assign({}, baseItem, {
                        tMult: pVal,
                        rawTMult: pT,
                        rawGMult: pG,
                        perSameCountryMult: pSame,
                        dmgReduce: pRed,
                        isManualNaisei: false
                    }));
                }

                if (ev.isGuard) {
                    var gVal = pT + (pSame * 4) + (pRed * 15) + passiveAdjEst;
                    if (gVal > 0 || pSame > 0 || pRed > 0) {
                        var gItem = Object.assign({}, baseItem, {
                            tMult: gVal,
                            rawTMult: pT,
                            rawGMult: pG,
                            perSameCountryMult: pSame,
                            dmgReduce: pRed,
                            isManualNaisei: false
                        });
                        if (ev.mustBeSameBase) guardBoundPool.push(gItem);
                        else guardGlobalPool.push(gItem);
                    }
                } else {
                    if (ev.isPassive && (pT > 0 || pSame > 0 || pRed > 0)) {
                        var pScore = pT + (pSame * 4) + (pRed * 15) + passiveAdjEst;
                        var pItem = Object.assign({}, baseItem, {
                            tMult: pScore,
                            rawTMult: pT,
                            rawGMult: pG,
                            perSameCountryMult: pSame,
                            dmgReduce: pRed,
                            isManualNaisei: false
                        });
                        if (ev.mustBeSameBase) frontBoundPool.push(pItem);
                        else frontGlobalPool.push(pItem);
                    }

                    if (ev.hasManualNaisei && (aT > 0 || aSame > 0 || aRed > 0)) {
                        var maxFkC = SharedDB.safeNum(c.maxFukushoCost, 0);
                        var maxLvC = getMaxSkillLevel(c);
                        var isHaC = SharedDB.isHaBusho(c);
                        var totalWithAdjC = SharedDB.safeNum(estimatedTotalWithAdjMap[c.uniqueId], aT);
                        var adjUnlockBonus = maxFkC > 0 ? (200 + maxFkC * 30) : ((isHaC || totalWithAdjC >= 1500) ? 0 : -200);
                        var skillLvBonus = maxLvC >= 10 ? 150 : (maxLvC > 0 ? (maxLvC - 10) * 40 : 0);
                        var aScore = Math.max(aT, totalWithAdjC) + (aSame * 4) + (aRed * 15) + adjUnlockBonus + skillLvBonus;
                        var aItem = Object.assign({}, baseItem, {
                            tMult: aScore,
                            rawTMult: aT,
                            rawGMult: aG,
                            perSameCountryMult: aSame,
                            dmgReduce: aRed,
                            isManualNaisei: true
                        });
                        if (ev.mustBeSameBase) frontBoundPool.push(aItem);
                        else frontGlobalPool.push(aItem);
                    }
                }
            }

            var dedupByCardNo = function(pool, usedNosSet) {
                var bestMap = Object.create(null);
                for (var idx = 0; idx < pool.length; idx++) {
                    var it = pool[idx];
                    var cNo = getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId);
                    if (usedNosSet && usedNosSet.has(cNo)) continue;
                    if (!bestMap[cNo] || it.tMult > bestMap[cNo].tMult) bestMap[cNo] = it;
                }
                return Object.values(bestMap);
            };

            var usedNos = new Set();
            var pickedNanbanTaishu = [];

            if (isNanbanMode) {
                var allPassiveForNanban = dedupByCardNo(nanbanPassivePool, usedNos);
                var purePassiveForNanban = allPassiveForNanban.filter(function(x) { return !x.hasManualNaisei; });
                var activeCapablePassiveForNanban = allPassiveForNanban.filter(function(x) { return Boolean(x.hasManualNaisei); });

                var getNanbanPriorityScore = function(it) {
                    var val = SharedDB.safeNum(it.tMult, 0);
                    var c = SharedDB.safeNum(it.effectiveCost, 0);
                    var score = val + (c * 15);
                    if (c <= 3.0 + 1e-6) {
                        score -= 5000;
                    }
                    return score;
                };

                var sortByNanbanValue = function(a, b) {
                    var diffScore = getNanbanPriorityScore(b) - getNanbanPriorityScore(a);
                    if (Math.abs(diffScore) > 1e-4) return diffScore;
                    var diffVal = SharedDB.safeNum(b.tMult, 0) - SharedDB.safeNum(a.tMult, 0);
                    if (Math.abs(diffVal) > 1e-4) return diffVal;
                    if (Math.abs(b.effectiveCost - a.effectiveCost) > 1e-6) return b.effectiveCost - a.effectiveCost;
                    if (b.isBound !== a.isBound) return b.isBound ? 1 : -1;
                    return 0;
                };

                var sortedPurePassive = purePassiveForNanban.slice().sort(sortByNanbanValue);
                for (var ni = 0; ni < sortedPurePassive.length && pickedNanbanTaishu.length < 5; ni++) {
                    var nIt = sortedPurePassive[ni];
                    var nNo = getNormalizedBushoNo(nIt.card) || String(nIt.card.cardNo || nIt.card.uniqueId);
                    if (usedNos.has(nNo)) continue;
                    pickedNanbanTaishu.push(nIt);
                    usedNos.add(nNo);
                }

                if (pickedNanbanTaishu.length < 5) {
                    var fallbackPoolN = activeCapablePassiveForNanban.filter(function(x) {
                        var nNoF = getNormalizedBushoNo(x.card) || String(x.card.cardNo || x.card.uniqueId);
                        return !usedNos.has(nNoF);
                    }).sort(sortByNanbanValue);
                    for (var ni3 = 0; ni3 < fallbackPoolN.length && pickedNanbanTaishu.length < 5; ni3++) {
                        var nIt3 = fallbackPoolN[ni3];
                        var nNo3 = getNormalizedBushoNo(nIt3.card) || String(nIt3.card.cardNo || nIt3.card.uniqueId);
                        pickedNanbanTaishu.push(nIt3);
                        usedNos.add(nNo3);
                    }
                }
            }

            var hManualSlots = [];
            var kManualSlots = [];
            var pickedHPassives = [];
            var pickedKPassives = [];

            var filterPassiveOnly = function(pool) {
                return pool.filter(function(x) { return !x.isManualNaisei && x.isPassive; });
            };
            var filterNaiseiOnly = function(pool) {
                return pool.filter(function(x) { return Boolean(x.isManualNaisei); });
            };

            if (isHonkyoDef) {
                var kNaiseiCands = dedupByCardNo(filterNaiseiOnly(frontGlobalPool), usedNos);
                var kNaiseiPicked = maxKyotenNaisei > 0 ? solveDeckKnapsackWithNaiseiLimits(kyotenLimit, maxKyotenNaisei, 0, kNaiseiCands) : [];
                kNaiseiPicked.forEach(function(it) {
                    usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId));
                    kManualSlots.push(it);
                });
                var kUsedCost = kNaiseiPicked.reduce(function(s, x) { return s + x.effectiveCost; }, 0);
                var kPassiveCands = dedupByCardNo(filterPassiveOnly(frontGlobalPool), usedNos);
                var kPassivePicked = solveDeckKnapsackWithNaiseiLimits(Math.max(0, kyotenLimit - kUsedCost), 0, 0, kPassiveCands);
                kPassivePicked.forEach(function(it) {
                    usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId));
                    pickedKPassives.push(it);
                });

                var hNaiseiCands = dedupByCardNo(filterNaiseiOnly(frontBoundPool.concat(frontGlobalPool)), usedNos);
                var hNaiseiPicked = maxHonkyoNaisei > 0 ? solveDeckKnapsackWithNaiseiLimits(honkyoLimit, maxHonkyoNaisei, Math.min(1, maxHonkyoNaisei), hNaiseiCands) : [];
                hNaiseiPicked.forEach(function(it) {
                    usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId));
                    hManualSlots.push(it);
                });
                var hUsedCost = hNaiseiPicked.reduce(function(s, x) { return s + x.effectiveCost; }, 0);
                var hPassiveCands = dedupByCardNo(filterPassiveOnly(frontBoundPool.concat(frontGlobalPool)), usedNos);
                var hPassivePicked = solveDeckKnapsackWithNaiseiLimits(Math.max(0, honkyoLimit - hUsedCost), 0, 0, hPassiveCands);
                hPassivePicked.forEach(function(it) {
                    usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId));
                    pickedHPassives.push(it);
                });
            } else {
                var hNaiseiCands2 = dedupByCardNo(filterNaiseiOnly(frontGlobalPool), usedNos);
                var hNaiseiPicked2 = maxHonkyoNaisei > 0 ? solveDeckKnapsackWithNaiseiLimits(honkyoLimit, maxHonkyoNaisei, 0, hNaiseiCands2) : [];
                hNaiseiPicked2.forEach(function(it) {
                    usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId));
                    hManualSlots.push(it);
                });
                var hUsedCost2 = hNaiseiPicked2.reduce(function(s, x) { return s + x.effectiveCost; }, 0);
                var hPassiveCands2 = dedupByCardNo(filterPassiveOnly(frontGlobalPool), usedNos);
                var hPassivePicked2 = solveDeckKnapsackWithNaiseiLimits(Math.max(0, honkyoLimit - hUsedCost2), 0, 0, hPassiveCands2);
                hPassivePicked2.forEach(function(it) {
                    usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId));
                    pickedHPassives.push(it);
                });

                var kNaiseiCands2 = dedupByCardNo(filterNaiseiOnly(frontBoundPool.concat(frontGlobalPool)), usedNos);
                var kNaiseiPicked2 = maxKyotenNaisei > 0 ? solveDeckKnapsackWithNaiseiLimits(kyotenLimit, maxKyotenNaisei, Math.min(1, maxKyotenNaisei), kNaiseiCands2) : [];
                kNaiseiPicked2.forEach(function(it) {
                    usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId));
                    kManualSlots.push(it);
                });
                var kUsedCost2 = kNaiseiPicked2.reduce(function(s, x) { return s + x.effectiveCost; }, 0);
                var kPassiveCands2 = dedupByCardNo(filterPassiveOnly(frontBoundPool.concat(frontGlobalPool)), usedNos);
                var kPassivePicked2 = solveDeckKnapsackWithNaiseiLimits(Math.max(0, kyotenLimit - kUsedCost2), 0, 0, kPassiveCands2);
                kPassivePicked2.forEach(function(it) {
                    usedNos.add(getNormalizedBushoNo(it.card) || String(it.card.cardNo || it.card.uniqueId));
                    pickedKPassives.push(it);
                });
            }

            hManualSlots.sort(function(a, b) {
                if (a.isBound !== b.isBound) return a.isBound ? -1 : 1;
                return b.tMult - a.tMult;
            });
            kManualSlots.sort(function(a, b) {
                if (a.isBound !== b.isBound) return a.isBound ? -1 : 1;
                return b.tMult - a.tMult;
            });
            pickedHPassives.sort(function(a, b) { return b.tMult - a.tMult; });
            pickedKPassives.sort(function(a, b) { return b.tMult - a.tMult; });

            // 本拠⇔拠点のコスト端数スワップ＆空き枠再充填
            (function optimizeCrossDeckSwapsAndRefill() {
                var calcDeckCost = function(manuals, passives) {
                    return manuals.reduce(function(s, x) { return s + x.effectiveCost; }, 0) +
                           passives.reduce(function(s, x) { return s + x.effectiveCost; }, 0);
                };

                for (var iter = 0; iter < 6; iter++) {
                    var curHCost = calcDeckCost(hManualSlots, pickedHPassives);
                    var curKCost = calcDeckCost(kManualSlots, pickedKPassives);
                    var remH = honkyoLimit - curHCost;
                    var remK = kyotenLimit - curKCost;

                    var hPoolBase = isHonkyoDef ? frontBoundPool.concat(frontGlobalPool) : frontGlobalPool;
                    var kPoolBase = isHonkyoDef ? frontGlobalPool : frontBoundPool.concat(frontGlobalPool);
                    var baseAddH = remH >= 0.5 - 1e-6 ? solveDeckKnapsackWithNaiseiLimits(remH, 0, 0, dedupByCardNo(filterPassiveOnly(hPoolBase), usedNos)) : [];
                    var baseAddK = remK >= 0.5 - 1e-6 ? solveDeckKnapsackWithNaiseiLimits(remK, 0, 0, dedupByCardNo(filterPassiveOnly(kPoolBase), usedNos)) : [];
                    var bestGain = baseAddH.reduce(function(s, x) { return s + x.tMult; }, 0) +
                                   baseAddK.reduce(function(s, x) { return s + x.tMult; }, 0);
                    var bestAction = null;

                    var trySwapLists = function(listH, listK, listType) {
                        for (var hi = 0; hi < listH.length; hi++) {
                            var hIt = listH[hi];
                            if (!hIt || hIt.isBound) continue;
                            for (var ki = 0; ki < listK.length; ki++) {
                                var kIt = listK[ki];
                                if (!kIt || kIt.isBound) continue;
                                var diff = kIt.effectiveCost - hIt.effectiveCost;
                                if (Math.abs(diff) < 1e-6) continue;

                                var newHCost = curHCost + diff;
                                var newKCost = curKCost - diff;
                                if (newHCost > honkyoLimit + 1e-6 || newKCost > kyotenLimit + 1e-6) continue;

                                var newRemH = honkyoLimit - newHCost;
                                var newRemK = kyotenLimit - newKCost;

                                var simUsed = new Set(usedNos);
                                var addH = [], addK = [];
                                if (newRemH >= newRemK) {
                                    if (newRemH >= 0.5 - 1e-6) {
                                        addH = solveDeckKnapsackWithNaiseiLimits(newRemH, 0, 0, dedupByCardNo(filterPassiveOnly(hPoolBase), simUsed));
                                        addH.forEach(function(x) { simUsed.add(getNormalizedBushoNo(x.card) || String(x.card.cardNo || x.card.uniqueId)); });
                                    }
                                    if (newRemK >= 0.5 - 1e-6) {
                                        addK = solveDeckKnapsackWithNaiseiLimits(newRemK, 0, 0, dedupByCardNo(filterPassiveOnly(kPoolBase), simUsed));
                                    }
                                } else {
                                    if (newRemK >= 0.5 - 1e-6) {
                                        addK = solveDeckKnapsackWithNaiseiLimits(newRemK, 0, 0, dedupByCardNo(filterPassiveOnly(kPoolBase), simUsed));
                                        addK.forEach(function(x) { simUsed.add(getNormalizedBushoNo(x.card) || String(x.card.cardNo || x.card.uniqueId)); });
                                    }
                                    if (newRemH >= 0.5 - 1e-6) {
                                        addH = solveDeckKnapsackWithNaiseiLimits(newRemH, 0, 0, dedupByCardNo(filterPassiveOnly(hPoolBase), simUsed));
                                    }
                                }

                                var gain = addH.reduce(function(s, x) { return s + x.tMult; }, 0) +
                                           addK.reduce(function(s, x) { return s + x.tMult; }, 0);
                                if (gain > bestGain + 1e-6) {
                                    bestGain = gain;
                                    bestAction = { type: listType, hi: hi, ki: ki, addH: addH, addK: addK };
                                }
                            }
                        }
                    };

                    trySwapLists(hManualSlots, kManualSlots, 'MANUAL');
                    trySwapLists(pickedHPassives, pickedKPassives, 'PASSIVE');

                    if (!bestAction) break;

                    if (bestAction.type === 'MANUAL') {
                        var tmpM = hManualSlots[bestAction.hi];
                        hManualSlots[bestAction.hi] = kManualSlots[bestAction.ki];
                        kManualSlots[bestAction.ki] = tmpM;
                    } else {
                        var tmpP = pickedHPassives[bestAction.hi];
                        pickedHPassives[bestAction.hi] = pickedKPassives[bestAction.ki];
                        pickedKPassives[bestAction.ki] = tmpP;
                    }

                    bestAction.addH.forEach(function(x) {
                        usedNos.add(getNormalizedBushoNo(x.card) || String(x.card.cardNo || x.card.uniqueId));
                        pickedHPassives.push(x);
                    });
                    bestAction.addK.forEach(function(x) {
                        usedNos.add(getNormalizedBushoNo(x.card) || String(x.card.cardNo || x.card.uniqueId));
                        pickedKPassives.push(x);
                    });
                }

                hManualSlots.sort(function(a, b) {
                    if (a.isBound !== b.isBound) return a.isBound ? -1 : 1;
                    return b.tMult - a.tMult;
                });
                kManualSlots.sort(function(a, b) {
                    if (a.isBound !== b.isBound) return a.isBound ? -1 : 1;
                    return b.tMult - a.tMult;
                });
                pickedHPassives.sort(function(a, b) { return b.tMult - a.tMult; });
                pickedKPassives.sort(function(a, b) { return b.tMult - a.tMult; });
            })();

            var pickedHGuards = [];
            var pickedKGuards = [];
            if (isHonkyoDef) {
                var hgPool = dedupByCardNo(guardBoundPool.concat(guardGlobalPool), usedNos);
                pickedHGuards = SharedDB.solveKnapsackDP(honkyoLimit, hgPool).picked;
                pickedHGuards.forEach(function(g) { usedNos.add(getNormalizedBushoNo(g.card) || String(g.card.cardNo || g.card.uniqueId)); });

                var kgPool = dedupByCardNo(guardGlobalPool, usedNos);
                pickedKGuards = SharedDB.solveKnapsackDP(kyotenLimit, kgPool).picked;
                pickedKGuards.forEach(function(g) { usedNos.add(getNormalizedBushoNo(g.card) || String(g.card.cardNo || g.card.uniqueId)); });
            } else {
                var kgPool2 = dedupByCardNo(guardBoundPool.concat(guardGlobalPool), usedNos);
                pickedKGuards = SharedDB.solveKnapsackDP(kyotenLimit, kgPool2).picked;
                pickedKGuards.forEach(function(g) { usedNos.add(getNormalizedBushoNo(g.card) || String(g.card.cardNo || g.card.uniqueId)); });

                var hgPool2 = dedupByCardNo(guardGlobalPool, usedNos);
                pickedHGuards = SharedDB.solveKnapsackDP(honkyoLimit, hgPool2).picked;
                pickedHGuards.forEach(function(g) { usedNos.add(getNormalizedBushoNo(g.card) || String(g.card.cardNo || g.card.uniqueId)); });
            }

            var activeSlots = {};
            for (var hi2 = 0; hi2 < hManualSlots.length; hi2++) activeSlots['h' + hi2] = hManualSlots[hi2];
            for (var ki2 = 0; ki2 < kManualSlots.length; ki2++) activeSlots['k' + ki2] = kManualSlots[ki2];

            if (shouldAutoWeather) {
                Object.keys(activeSlots).forEach(function(sId) {
                    if (activeSlots[sId].weather) AppCards.slotWeathers[sId] = activeSlots[sId].weather;
                });
            }

            var allActiveItems = [];
            Object.keys(activeSlots).forEach(function(sId) {
                var it = activeSlots[sId];
                var curW = shouldAutoWeather ? it.weather : (AppCards.slotWeathers[sId] || it.weather || 'SUN');
                var reEv = evaluateCardDef(it.card, targetTroopData, curW, true);
                it.rawTMult = reEv.activeTMult;
                it.rawGMult = reEv.activeGMult;
                it.firstTMult = reEv.firstTMult > 0 ? reEv.firstTMult : reEv.activeTMult;
                it.firstGMult = reEv.firstGMult;
                it.perSameCountryMult = reEv.activePerCountryMult;
                it.reqCountry = reEv.reqCountry;
                it.dmgReduce = reEv.activeDmgReduce;
                it.masterRole = 'active';
                it.slotWeather = curW;
                it.isExactDefendedBaseSlot = isHonkyoDef ? (sId === 'h0') : (sId === 'k0');
                it.isGuardMaster = false;
                allActiveItems.push(it);
            });

            pickedNanbanTaishu.forEach(function(x) { x.masterRole = 'passive'; x.slotWeather = 'SUN'; x.isExactDefendedBaseSlot = true; x.isGuardMaster = false; });
            pickedHPassives.forEach(function(x) { x.masterRole = 'passive'; x.slotWeather = 'SUN'; x.isExactDefendedBaseSlot = isHonkyoDef; x.isGuardMaster = false; });
            pickedKPassives.forEach(function(x) { x.masterRole = 'passive'; x.slotWeather = 'SUN'; x.isExactDefendedBaseSlot = !isHonkyoDef; x.isGuardMaster = false; });
            pickedHGuards.forEach(function(x) { x.masterRole = 'guard'; x.slotWeather = 'SUN'; x.isExactDefendedBaseSlot = isHonkyoDef; x.isGuardMaster = true; });
            pickedKGuards.forEach(function(x) { x.masterRole = 'guard'; x.slotWeather = 'SUN'; x.isExactDefendedBaseSlot = !isHonkyoDef; x.isGuardMaster = true; });

            var allSelectedItems = pickedNanbanTaishu.concat(allActiveItems, pickedHPassives, pickedKPassives, pickedHGuards, pickedKGuards);

            var assignedAdjutantsMap = (defAdjutantMode === 'CURRENT') ? null : Object.create(null);
            var adjutantAddedTroopBuffMap = Object.create(null);
            var adjutantAddedGenBuffMap = Object.create(null);
            var usedAdjutantCostMap = Object.create(null);
            var additionalAdjutantTroopBuff = 0;
            var additionalAdjutantGenBuff = 0;
            var totalDefenderAdjDefBonus = 0;

            var allDeckUsedIds = new Set();
            var allDeckUsedNos = new Set();
            allSelectedItems.forEach(function(x) {
                allDeckUsedIds.add(String(x.card.uniqueId));
                var xNo = getNormalizedBushoNo(x.card);
                if (xNo) allDeckUsedNos.add(xNo);
            });

            var masterList = [];
            allSelectedItems.forEach(function(it) {
                if (it.card && SharedDB.safeNum(it.card.maxFukushoCost, 0) > 0) {
                    var rWeight = (SharedDB.RARITY_ORDER[String(it.card.rarity || 'SL').toUpperCase()] || 1) * 10000000;
                    var roleWeight = (it.masterRole === 'active' && it.isExactDefendedBaseSlot) ? 5000000 : 0;
                    var itOrigC = SharedDB.safeNum(it.card.originalCost !== undefined ? it.card.originalCost : it.card.cost, 4.5);
                    var itCurC = SharedDB.safeNum(effectiveCostMap[it.card.uniqueId] !== undefined ? effectiveCostMap[it.card.uniqueId] : it.card.cost, itOrigC);
                    var copyUnit = getMasterCopyUnitValue(it.card, it);
                    var awakeInfoG = SharedDB.getAwakeningInfo ? SharedDB.getAwakeningInfo(it.card) : null;
                    var firstGVal = SharedDB.safeNum(it.firstGMult, 0);
                    var copyUnitG = (awakeInfoG && awakeInfoG.hasAwakening && awakeInfoG.isFirstSkillTarget && awakeInfoG.multiplier > 1.0 && firstGVal > 0)
                        ? (firstGVal / awakeInfoG.multiplier)
                        : firstGVal;
                    masterList.push({
                        card: it.card,
                        role: it.masterRole || (it.isGuardMaster ? 'guard' : 'passive'),
                        slotWeather: it.slotWeather || 'SUN',
                        currentMasterCost: itCurC,
                        targetMasterCost: itOrigC,
                        isExactDefendedBaseSlot: Boolean(it.isExactDefendedBaseSlot),
                        isGuardMaster: Boolean(it.isGuardMaster),
                        maxCost: SharedDB.safeNum(it.card.maxFukushoCost, 4.5),
                        baseCopyTVal: copyUnit,
                        baseCopyGVal: copyUnitG,
                        priority: rWeight + roleWeight + SharedDB.safeNum(it.rawTMult, 0) * 1000 + SharedDB.safeNum(it.firstGMult, 0) * 10
                    });
                }
            });
            masterList.sort(function(a, b) { return b.priority - a.priority; });

            var usedMirrorIds = new Set();
            var usedMirrorNos = new Set();

            masterList.forEach(function(master) {
                var mCard = master.card;
                var mKey = String(mCard.uniqueId);
                adjutantAddedTroopBuffMap[mKey] = 0;
                adjutantAddedGenBuffMap[mKey] = 0;
                usedAdjutantCostMap[mKey] = 0;
                var existing = [];
                if ((defAdjutantMode === 'CURRENT' || defAdjutantMode === 'FILL_EMPTY') && Array.isArray(mCard.fukusho)) {
                    mCard.fukusho.forEach(function(rawFk) {
                        if (!isAdjutantRarityAllowed(mCard, rawFk)) return;
                        if (!isAdjutantAllowedByNameAndNo(mCard, existing, rawFk)) return;
                        var fkCostEx = SharedDB.safeNum((rawFk.card && rawFk.card.cost) !== undefined ? rawFk.card.cost : rawFk.cost, 0);
                        if (!canPlaceAdjutantOnMaster(master.currentMasterCost, usedAdjutantCostMap[mKey], master.maxCost, fkCostEx)) return;

                        var inf = getMirrorInfoWithTeiren(rawFk);
                        var isTeisenFk = isTeisenAdjutantObject(rawFk);
                        var st = SharedDB.getAdjutantStatusEffect(rawFk, inf);
                        usedAdjutantCostMap[mKey] += fkCostEx;
                        totalDefenderAdjDefBonus += st.defBonus;

                        var fkId = String(rawFk.uniqueId || rawFk.id || '');
                        var fkNo = getNormalizedBushoNo(rawFk);
                        if (fkId) usedMirrorIds.add(fkId);
                        if (fkNo) usedMirrorNos.add(fkNo);

                        if (inf || isTeisenFk) {
                            var rate = resolveAdjutantCopyRate(mCard, rawFk, inf);
                            var lbl = isTeisenFk ? ((st.isGo ? '[護]' : st.isBu ? '[武]' : '') + '帝仙鏡 ' + rate + '% [主将C1化]') : formatMirrorLabelWithCost(inf, rate);
                            existing.push(Object.assign({}, rawFk, {
                                cardNo: fkNo || String(rawFk.cardNo || ''),
                                copyRate: rate,
                                label: lbl
                            }));
                            var addT = master.baseCopyTVal * (rate / 100);
                            var addG = master.baseCopyGVal * (rate / 100);
                            additionalAdjutantTroopBuff += addT;
                            additionalAdjutantGenBuff += addG;
                            adjutantAddedTroopBuffMap[mKey] += addT;
                            adjutantAddedGenBuffMap[mKey] += addG;
                        } else {
                            var gCandEx = buildDefGeneralAdjutantCand(rawFk, master.role, targetTroopData, master.slotWeather || 'SUN', master.isExactDefendedBaseSlot);
                            if (gCandEx) {
                                existing.push(Object.assign({}, rawFk, { cardNo: fkNo || String(rawFk.cardNo || ''), label: gCandEx.label }));
                                additionalAdjutantTroopBuff += gCandEx.genTMult;
                                additionalAdjutantGenBuff += gCandEx.genGMult;
                                adjutantAddedTroopBuffMap[mKey] += gCandEx.genTMult;
                                adjutantAddedGenBuffMap[mKey] += gCandEx.genGMult;
                            } else {
                                existing.push(Object.assign({}, rawFk, {
                                    cardNo: fkNo || String(rawFk.cardNo || ''),
                                    label: rawFk.label || ((st.isBu ? '[武]' : st.isGo ? '[護]' : st.isEi ? '[鋭]' : '') + '一般副将')
                                }));
                            }
                        }
                    });
                }
                if (assignedAdjutantsMap) assignedAdjutantsMap[mKey] = existing;
            });

            if (defAdjutantMode !== 'CURRENT') {
                var availableMirrors = allMirrorPool.filter(function(m) {
                    var mUidF = String(m.uniqueId || '');
                    var mNoF = getNormalizedBushoNo(m);
                    return (!mUidF || !allDeckUsedIds.has(mUidF)) &&
                           (!mNoF || !allDeckUsedNos.has(mNoF)) &&
                           (!mUidF || !usedTeisenCardIds.has(mUidF)) &&
                           (!mNoF || !usedTeisenCardNos.has(mNoF));
                });
                var availableGeneralPool = allGeneralPool.filter(function(gc) {
                    var gUidF = String(gc.uniqueId || '');
                    var gNoF = getNormalizedBushoNo(gc);
                    return (!gUidF || !allDeckUsedIds.has(gUidF)) &&
                           (!gNoF || !allDeckUsedNos.has(gNoF)) &&
                           (!gUidF || !usedTeisenCardIds.has(gUidF)) &&
                           (!gNoF || !usedTeisenCardNos.has(gNoF));
                });

                masterList.forEach(function(master) {
                    var mCard = master.card;
                    var mKey = String(mCard.uniqueId);
                    var mRarity = String(mCard.rarity || 'SL').toUpperCase();
                    var maxSlots = mRarity === 'SL' ? 2 : 1;
                    var currentAssigned = assignedAdjutantsMap[mKey];

                    if (preTeisenAssignedMap[mCard.uniqueId] && currentAssigned.length < maxSlots) {
                        var tWrapper = preTeisenAssignedMap[mCard.uniqueId];
                        var tCard = tWrapper.card || tWrapper;
                        var tNoChk = getNormalizedBushoNo(tWrapper) || getNormalizedBushoNo(tCard);
                        if (isAdjutantRarityAllowed(mCard, tCard) &&
                            isAdjutantAllowedByNameAndNo(mCard, currentAssigned, tCard) &&
                            (!tNoChk || !usedMirrorNos.has(tNoChk))) {
                            var tCost = SharedDB.safeNum(tCard.cost, 4.0);
                            if (canPlaceAdjutantOnMaster(master.currentMasterCost, usedAdjutantCostMap[mKey], master.maxCost, tCost)) {
                                var tRate = resolveAdjutantCopyRate(mCard, tCard, { type: 'teiren', label: '帝錬鏡', rate: 100 });
                                var tSt = SharedDB.getAdjutantStatusEffect(tCard, { type: 'senkyo', rarity: 'SL', rate: 100 });
                                usedAdjutantCostMap[mKey] += tCost;
                                totalDefenderAdjDefBonus += tSt.defBonus;
                                if (tWrapper.uniqueId) usedMirrorIds.add(String(tWrapper.uniqueId));
                                if (tNoChk) usedMirrorNos.add(tNoChk);

                                currentAssigned.push({
                                    name: tCard.name || '副将の帝仙鏡',
                                    cardNo: tNoChk || String(tCard.cardNo || ''),
                                    imageSrc: tCard.imageSrc || (tCard.cardNo ? 'https://3gokushi.jp/img/card/card_' + tCard.cardNo + '.jpg' : ''),
                                    rarity: tCard.rarity || 'SL',
                                    cost: tCost,
                                    baseDefense: SharedDB.safeNum(tCard.baseDefense, 0),
                                    baseDefenseDetails: tCard.baseDefenseDetails || tCard.defenseDetails || null,
                                    label: (tSt.isGo ? '[護]' : tSt.isBu ? '[武]' : '') + '帝仙鏡 ' + tRate + '% [主将C1化]',
                                    copyRate: tRate,
                                    uniqueId: tWrapper.uniqueId,
                                    info: { type: 'senkyo', rate: tRate }
                                });
                                var addTT = master.baseCopyTVal * (tRate / 100);
                                var addGT = master.baseCopyGVal * (tRate / 100);
                                additionalAdjutantTroopBuff += addTT;
                                additionalAdjutantGenBuff += addGT;
                                adjutantAddedTroopBuffMap[mKey] += addTT;
                                adjutantAddedGenBuffMap[mKey] += addGT;
                            }
                        }
                    }

                    if (currentAssigned.length >= maxSlots) return;

                    var unusedForMaster = availableMirrors.filter(function(fk) {
                        var fkId = String(fk.uniqueId || '');
                        var fkNo = getNormalizedBushoNo(fk);
                        return (!fkId || !usedMirrorIds.has(fkId)) && (!fkNo || !usedMirrorNos.has(fkNo));
                    });

                    var validGenCands = [];
                    for (var gi = 0; gi < availableGeneralPool.length; gi++) {
                        var gc = availableGeneralPool[gi];
                        var gcId = String(gc.uniqueId || '');
                        var gcNo = getNormalizedBushoNo(gc);
                        if (!isAdjutantRarityAllowed(mCard, gc)) continue;
                        if ((gcId && usedMirrorIds.has(gcId)) || (gcNo && usedMirrorNos.has(gcNo))) continue;
                        var gCand = buildDefGeneralAdjutantCand(gc, master.role, targetTroopData, master.slotWeather || 'SUN', master.isExactDefendedBaseSlot);
                        if (gCand) validGenCands.push(gCand);
                    }

                    var chosenList = selectBestAdjutantsForMaster(
                        master,
                        currentAssigned,
                        usedAdjutantCostMap[mKey],
                        unusedForMaster,
                        validGenCands,
                        usedMirrorIds,
                        usedMirrorNos
                    );

                    chosenList.forEach(function(chosenFk) {
                        var chId = String(chosenFk.uniqueId || '');
                        var chNo = getNormalizedBushoNo(chosenFk);
                        if (chNo && usedMirrorNos.has(chNo)) return;
                        if (chId) usedMirrorIds.add(chId);
                        if (chNo) usedMirrorNos.add(chNo);
                        var chCost = SharedDB.safeNum((chosenFk.card && chosenFk.card.cost) !== undefined ? chosenFk.card.cost : chosenFk.cost, 0);
                        usedAdjutantCostMap[mKey] += chCost;
                        totalDefenderAdjDefBonus += SharedDB.safeNum(chosenFk.defBonus, 0);
                        currentAssigned.push(chosenFk);
                        if (chosenFk.isGeneralSkill && chosenFk.genStats) {
                            var gT = SharedDB.safeNum(chosenFk.genStats.defT, 0);
                            var gG = SharedDB.safeNum(chosenFk.genStats.defG, 0);
                            additionalAdjutantTroopBuff += gT;
                            additionalAdjutantGenBuff += gG;
                            adjutantAddedTroopBuffMap[mKey] += gT;
                            adjutantAddedGenBuffMap[mKey] += gG;
                        } else {
                            var ratePct = resolveAdjutantCopyRate(mCard, chosenFk, chosenFk.info);
                            var addT = master.baseCopyTVal * (ratePct / 100);
                            var addG = master.baseCopyGVal * (ratePct / 100);
                            additionalAdjutantTroopBuff += addT;
                            additionalAdjutantGenBuff += addG;
                            adjutantAddedTroopBuffMap[mKey] += addT;
                            adjutantAddedGenBuffMap[mKey] += addG;
                        }
                    });
                });
            }

            var targetDeckItems = (isHonkyoDef ? hManualSlots.concat(pickedHPassives) : kManualSlots.concat(pickedKPassives)).concat(pickedNanbanTaishu);

            var pureTroopMult = additionalAdjutantTroopBuff;
            var pureGenMult = additionalAdjutantGenBuff;
            var dmgReduceSum = 0;

            allSelectedItems.forEach(function(it) {
                pureTroopMult += SharedDB.safeNum(it.rawTMult, 0);
                pureGenMult += SharedDB.safeNum(it.rawGMult, 0);
                if (it.perSameCountryMult > 0 && it.reqCountry) {
                    var sameCnt = countMatchingCountryCards(targetDeckItems, it.reqCountry);
                    var bonusSame = it.perSameCountryMult * sameCnt;
                    pureTroopMult += bonusSame;
                    pureGenMult += bonusSame;
                }
                dmgReduceSum += SharedDB.safeNum(it.dmgReduce, 0);
            });

            var calcPassiveListTotal = function(list) {
                var sum = 0;
                if (!Array.isArray(list)) return sum;
                list.forEach(function(pIt) {
                    var pAdjT = (adjutantAddedTroopBuffMap && adjutantAddedTroopBuffMap[String(pIt.card.uniqueId)]) || 0;
                    var pSameBonus = (pIt.perSameCountryMult > 0 && pIt.reqCountry)
                        ? pIt.perSameCountryMult * countMatchingCountryCards(targetDeckItems, pIt.reqCountry)
                        : 0;
                    sum += SharedDB.safeNum(pIt.rawTMult, 0) + pAdjT + pSameBonus;
                });
                return sum;
            };

            var nanbanPassiveTotal = calcPassiveListTotal(pickedNanbanTaishu);
            var hPassiveTotal = calcPassiveListTotal(pickedHPassives);
            var kPassiveTotal = calcPassiveListTotal(pickedKPassives);

            var defenderBaseDefSum = targetDeckItems.reduce(function(s, it) {
                return s + SharedDB.safeNum(it.card.baseDefense !== undefined ? it.card.baseDefense : it.card.defense, 1000);
            }, 0) + totalDefenderAdjDefBonus;

            var defenderBaseDef7Map = Object.create(null);
            DEF_COLUMNS.forEach(function(col) {
                var colSum = 0;
                targetDeckItems.forEach(function(it) {
                    var c = it && it.card;
                    if (!c) return;
                    var det = c.baseDefenseDetails || c.defenseDetails;
                    var val = (det && det[col] !== undefined)
                        ? SharedDB.safeNum(det[col], 0)
                        : SharedDB.safeNum(c.baseDefense !== undefined ? c.baseDefense : c.defense, 1000);
                    colSum += val;

                    var adjs = assignedAdjutantsMap ? assignedAdjutantsMap[String(c.uniqueId)] : (Array.isArray(c.fukusho) ? c.fukusho : []);
                    if (Array.isArray(adjs)) {
                        adjs.forEach(function(fk) {
                            if (!fk) return;
                            var fkCard = fk.card || fk;
                            var fkDet = fkCard.baseDefenseDetails || fkCard.defenseDetails;
                            var fkColVal = (fkDet && fkDet[col] !== undefined)
                                ? SharedDB.safeNum(fkDet[col], 0)
                                : SharedDB.safeNum(fkCard.baseDefense !== undefined ? fkCard.baseDefense : fkCard.defense, 0);
                            if (fkColVal > 0) {
                                var stFk = SharedDB.getAdjutantStatusEffect(fkCard, fk.info || getMirrorInfoWithTeiren(fk));
                                var rateFk = SharedDB.safeNum(stFk && stFk.buStatRate, 60) / 100;
                                colSum += Math.floor(fkColVal * rateFk);
                            }
                        });
                    }
                });
                defenderBaseDef7Map[col] = colSum;
            });

            var elGo = document.getElementById('optDefGoBuff');
            var currentGo = isDefGoEnabled ? SharedDB.safeNum(elGo && elGo.value, defGoBuffValue) : 0;
            var finalTroopMult = pureTroopMult + currentGo;
            var finalGenMult = pureGenMult + currentGo;

            var elevationMult = getElevationMultiplier();
            var buff10Mult = isDefBuff10 ? 1.1 : 1.0;

            var b8 = compute8TroopBreakdown(
                troop8Info,
                finalTroopMult,
                finalGenMult,
                defenderBaseDefSum,
                elevationMult,
                buff10Mult,
                defenderBaseDef7Map
            );
            var troopDefense = b8.totalTroopDef;
            var genDefense = b8.genDef;
            var baseTotalDefense = Math.floor(troopDefense / Math.max(1e-9, elevationMult * buff10Mult)) + Math.floor(defenderBaseDefSum * (1 + finalGenMult / 100));
            var finalTotalDefense = troopDefense + genDefense;

            var honkyoTotalCost = hManualSlots.reduce(function(s, x) { return s + x.effectiveCost; }, 0) +
                                  pickedHPassives.reduce(function(s, x) { return s + x.effectiveCost; }, 0);
            var kyotenTotalCost = kManualSlots.reduce(function(s, x) { return s + x.effectiveCost; }, 0) +
                                  pickedKPassives.reduce(function(s, x) { return s + x.effectiveCost; }, 0);
            var nanbanSavedCost = pickedNanbanTaishu.reduce(function(s, x) { return s + x.effectiveCost; }, 0);

            var setup = {
                isNanbanMode: isNanbanMode,
                pickedNanbanTaishu: pickedNanbanTaishu,
                nanbanSavedCost: nanbanSavedCost,
                nanbanPassiveTotal: nanbanPassiveTotal,
                hPassiveTotal: hPassiveTotal,
                kPassiveTotal: kPassiveTotal,
                targetBase: targetBase,
                targetTroopData: targetTroopData,
                troop8Items: troop8Info.items,
                troop8Breakdown: b8.breakdown,
                def7Map: b8.def7Map,
                def7List: b8.def7List,
                enemyDefType: troop8Info.enemyDefType,
                troopCount: troopCount,
                honkyoLimit: honkyoLimit,
                kyotenLimit: kyotenLimit,
                maxHonkyoNaisei: maxHonkyoNaisei,
                maxKyotenNaisei: maxKyotenNaisei,
                honkyoCost: honkyoTotalCost,
                kyotenCost: kyotenTotalCost,
                honkyoGuardCost: pickedHGuards.reduce(function(s, x) { return s + x.effectiveCost; }, 0),
                kyotenGuardCost: pickedKGuards.reduce(function(s, x) { return s + x.effectiveCost; }, 0),
                chosenActiveSlots: activeSlots,
                chosenBasePassives: pickedHPassives,
                chosenSubPassives: pickedKPassives,
                chosenBaseGuards: pickedHGuards,
                chosenSubGuards: pickedKGuards,
                assignedAdjutantsMap: assignedAdjutantsMap,
                adjutantAddedTroopBuffMap: adjutantAddedTroopBuffMap,
                adjutantAddedGenBuffMap: adjutantAddedGenBuffMap,
                effectiveCostMap: effectiveCostMap,
                totalDefenderBaseDef: defenderBaseDefSum,
                defenderBaseDef7Map: defenderBaseDef7Map,
                pureTroopMult: pureTroopMult,
                pureGenMult: pureGenMult,
                finalTroopMult: finalTroopMult,
                finalGenMult: finalGenMult,
                goBuff: currentGo,
                dmgReduceSum: Math.min(90, dmgReduceSum),
                troopDefense: troopDefense,
                genDefense: genDefense,
                baseTotalDefense: baseTotalDefense,
                elevation: defElevation,
                elevationMultiplier: elevationMult,
                buff10Multiplier: buff10Mult,
                finalTotalDefense: finalTotalDefense
            };

            currentDefSetup = setup;
            render(setup);
            var modeTag = isNanbanMode ? ("南蛮モード・太守" + pickedNanbanTaishu.length + "枠 / パッシブ合計+" + SharedDB.formatBuffNum(nanbanPassiveTotal) + "% / 節約" + nanbanSavedCost.toFixed(1) + "C") : "通常防衛モード";
            var elevTag = defElevation === 'HIGHLAND' ? '高地×1.2' : '通常×1.0';
            AppCards.setStatusLog("兵士防御最適化完了 (Ver. 2.14a / " + elevTag + " / " + modeTag + "): トータル防御力 " + finalTotalDefense.toLocaleString());
        } catch (err) {
            console.error("DefEngine.run Error:", err);
            AppCards.setStatusLog("兵士防御計算エラー: " + err.message, true);
        }
    }

    function getDisplayCard(card, setup) {
        if (!card || !setup || !setup.effectiveCostMap) return card;
        var effC = setup.effectiveCostMap[card.uniqueId];
        var origC = SharedDB.safeNum(card.originalCost !== undefined ? card.originalCost : card.cost, 4.5);
        if (effC === 1.0 && origC > 1.0) {
            return Object.assign({}, card, { cost: 1.0, hasTeisenkyo: true });
        }
        return card;
    }

    function render(setup) {
        var area = document.getElementById('defDeckResultArea');
        if (!area || !setup) return;

        var isHonkyoDef = (setup.targetBase === 'HONKYO');
        var baseLabel = isHonkyoDef ? '本拠・塔' : '拠点＋';
        var baseColor = isHonkyoDef ? 'text-amber-400' : 'text-sky-400';

        var renderActiveSlotHTML = function(slotKey, slotTitle, isAvailable) {
            if (!isAvailable) {
                return `
                    <div class="bg-red-950/20 border border-dashed border-red-900/60 rounded-xl p-2 flex flex-col items-center opacity-60">
                        <div class="w-full flex items-center justify-between pb-1 mb-1 border-b border-red-900/40">
                            <span class="text-[11px] font-bold text-red-400/80">${slotTitle}</span>
                            <span class="text-[9px] bg-red-950 text-red-300 px-1.5 py-0.5 rounded border border-red-700/50">拠点喪失</span>
                        </div>
                        <div class="w-full aspect-[3/4] border border-dashed border-red-900/40 rounded-lg flex flex-col items-center justify-center text-red-400/70 text-xs mt-1">
                            <i class="fa-solid fa-fire mb-1 text-base"></i><span>配置不可</span>
                        </div>
                    </div>
                `;
            }

            var currentW = AppCards.slotWeathers[slotKey] || 'SUN';
            var item = setup.chosenActiveSlots[slotKey];
            var weathers = [
                { k: 'SUN', l: '晴', c: 'bg-amber-600 text-white' },
                { k: 'CLOUD', l: '曇', c: 'bg-gray-600 text-white' },
                { k: 'RAIN', l: '雨', c: 'bg-blue-600 text-white' },
                { k: 'SNOW', l: '雪', c: 'bg-cyan-600 text-black font-bold' }
            ];
            var weatherBtns = weathers.map(function(w) {
                var active = currentW === w.k ? (w.c + ' font-bold shadow-sm') : 'bg-gray-800 text-gray-400 hover:text-white border border-gray-700';
                return '<button type="button" onclick="AppCards.changeSlotWeather(\'' + slotKey + '\', \'' + w.k + '\')" class="px-1.5 py-0.5 rounded text-[10px] transition ' + active + ' cursor-pointer">' + w.l + '</button>';
            }).join('');

            var cardContent = '';
            if (item) {
                var adjList = setup.assignedAdjutantsMap ? setup.assignedAdjutantsMap[String(item.card.uniqueId)] : null;
                var adjAddedT = (setup.adjutantAddedTroopBuffMap && setup.adjutantAddedTroopBuffMap[String(item.card.uniqueId)]) || 0;
                var totalSlotBuff = SharedDB.safeNum(item.rawTMult, 0) + adjAddedT;
                var scopeBadge = item.isBound
                    ? '<div class="absolute -top-2 left-0 bg-red-600 border border-red-400 text-white text-[8px] px-1 rounded-full shadow-md z-30 font-bold pointer-events-none">その拠点のみ</div>'
                    : '<div class="absolute -top-2 left-0 bg-emerald-600 border border-emerald-400 text-white text-[8px] px-1 rounded-full shadow-md z-30 font-bold pointer-events-none">全拠点有効</div>';

                cardContent = `
                    <div class="relative border ${item.isBound ? 'border-amber-400' : 'border-sky-400'} rounded-lg p-1.5 opacity-90 hover:opacity-100 hover:z-40 transition w-full mt-1">
                        ${SharedUI.getCardVisualHTML(getDisplayCard(item.card, setup), adjList)}
                        <div class="absolute -top-2 -right-2 bg-black border border-sky-400 text-sky-300 text-[8px] px-1 rounded-full shadow-md z-10 font-mono text-center leading-tight pointer-events-none">
                            防+${SharedDB.formatBuffNum(totalSlotBuff)}% (内政)
                        </div>
                        ${scopeBadge}
                    </div>
                `;
            } else {
                cardContent = `
                    <div class="w-full aspect-[3/4] border-2 border-dashed border-gray-800 rounded-lg flex flex-col items-center justify-center text-gray-600 text-xs mt-1">
                        <i class="fa-solid fa-user-slash mb-1 text-base"></i><span>未配置</span>
                    </div>
                `;
            }

            return `
                <div class="bg-sangoku-dark border border-gray-800 rounded-xl p-2 flex flex-col items-center">
                    <div class="w-full flex items-center justify-between pb-1 mb-1 border-b border-gray-800">
                        <span class="text-[11px] font-bold text-gray-300">${slotTitle}</span>
                        <div class="flex space-x-1">${weatherBtns}</div>
                    </div>
                    ${cardContent}
                </div>
            `;
        };

        var renderCardListHTML = function(list, isGuard) {
            if (!Array.isArray(list) || list.length === 0) return '<div class="text-xs text-gray-500 p-2 border border-dashed border-gray-800 rounded text-center col-span-full">該当なし</div>';
            return list.map(function(s) {
                var adjList = setup.assignedAdjutantsMap ? setup.assignedAdjutantsMap[String(s.card.uniqueId)] : null;
                var adjAddedT = (setup.adjutantAddedTroopBuffMap && setup.adjutantAddedTroopBuffMap[String(s.card.uniqueId)]) || 0;
                var dispT = SharedDB.safeNum(s.rawTMult, 0) + adjAddedT;
                var badgeStr = '防+' + SharedDB.formatBuffNum(dispT) + '% ' + (isGuard ? '(警護)' : '(自動)');

                return `
                <div class="relative border ${isGuard ? 'border-purple-500' : 'border-sky-600/70'} rounded-lg p-1.5 opacity-90 hover:opacity-100 hover:z-40 transition">
                    ${SharedUI.getCardVisualHTML(getDisplayCard(s.card, setup), adjList)}
                    <div class="absolute -top-2 -right-2 bg-black border ${isGuard ? 'border-purple-500 text-purple-400' : 'border-sky-400 text-sky-300'} text-[8px] px-1 rounded-full shadow-md z-10 font-mono text-center leading-tight pointer-events-none">
                        ${badgeStr}
                    </div>
                    ${s.isBound ? '<div class="absolute -top-2 left-0 bg-red-600 border border-red-400 text-white text-[8px] px-1 rounded-full shadow-md z-30 font-bold pointer-events-none">その拠点のみ</div>' : ''}
                </div>
            `;}).join('');
        };

        var def7RowsHTML = (setup.def7List || []).map(function(d7) {
            var isHighlight = (setup.enemyDefType === d7.key) || (d7.key === '双兵');
            return `
                <div class="flex items-center justify-between py-1 px-2.5 rounded ${isHighlight ? 'bg-sky-950/50 border border-sky-500/40' : 'hover:bg-white/5'}">
                    <span class="text-sm font-bold ${isHighlight ? 'text-sky-300' : 'text-gray-200'}">${d7.label}</span>
                    <span class="text-base font-extrabold font-mono tracking-wider ${isHighlight ? 'text-white' : 'text-sky-200'}">${d7.totalDefense.toLocaleString()}</span>
                </div>
            `;
        }).join('');

        var troop8RowsHTML = (setup.troop8Breakdown || []).map(function(b) {
            return `
                <div class="bg-black/40 border border-gray-800 rounded px-2.5 py-1.5 flex items-center justify-between text-xs font-mono">
                    <div>
                        <span class="font-bold text-white">${b.name}</span>
                        <span class="text-[10px] text-gray-400 ml-1">(${b.count.toLocaleString()}兵 / 基礎${Math.round(b.baseDefense * 10) / 10})</span>
                    </div>
                    <span class="text-sky-300 font-bold">${b.totalDefense.toLocaleString()}</span>
                </div>
            `;
        }).join('');

        var nanbanSectionHTML = '';
        if (setup.isNanbanMode) {
            var taishuSlotsHTML = '';
            for (var ti = 0; ti < 5; ti++) {
                var tItem = setup.pickedNanbanTaishu[ti];
                if (tItem) {
                    var tAdjList = setup.assignedAdjutantsMap ? setup.assignedAdjutantsMap[String(tItem.card.uniqueId)] : null;
                    var tAdjAddedT = (setup.adjutantAddedTroopBuffMap && setup.adjutantAddedTroopBuffMap[String(tItem.card.uniqueId)]) || 0;
                    var tDispT = SharedDB.safeNum(tItem.rawTMult, 0) + tAdjAddedT;
                    var tBadge = '防+' + SharedDB.formatBuffNum(tDispT) + '% (太守)';

                    taishuSlotsHTML += `
                        <div class="bg-black/60 border border-amber-500/50 rounded-xl p-2 flex flex-col items-center">
                            <div class="w-full flex items-center justify-between pb-1 mb-1 border-b border-amber-500/30">
                                <span class="text-[11px] font-bold text-amber-300">南蛮太守 ${ti + 1}</span>
                                <span class="text-[9px] bg-amber-950 text-amber-300 border border-amber-500/40 px-1.5 py-0.5 rounded font-mono font-bold">元C${tItem.effectiveCost.toFixed(1)} → C0</span>
                            </div>
                            <div class="relative border border-amber-400 rounded-lg p-1.5 opacity-95 hover:opacity-100 hover:z-40 transition w-full mt-1">
                                ${SharedUI.getCardVisualHTML(getDisplayCard(tItem.card, setup), tAdjList)}
                                <div class="absolute -top-2 -right-2 bg-black border border-amber-400 text-amber-300 text-[8px] px-1 rounded-full shadow-md z-10 font-mono text-center leading-tight pointer-events-none">
                                    ${tBadge}
                                </div>
                                <div class="absolute -top-2 left-0 bg-amber-600 border border-amber-300 text-black text-[8px] px-1 rounded-full shadow-md z-30 font-extrabold pointer-events-none">縛り無視</div>
                            </div>
                        </div>
                    `;
                } else {
                    taishuSlotsHTML += `
                        <div class="bg-black/40 border border-dashed border-gray-800 rounded-xl p-2 flex flex-col items-center">
                            <div class="w-full flex items-center justify-between pb-1 mb-1 border-b border-gray-800">
                                <span class="text-[11px] font-bold text-gray-500">南蛮太守 ${ti + 1}</span>
                                <span class="text-[9px] text-gray-600 font-mono">C0</span>
                            </div>
                            <div class="w-full aspect-[3/4] border-2 border-dashed border-gray-800 rounded-lg flex flex-col items-center justify-center text-gray-600 text-xs mt-1">
                                <i class="fa-solid fa-user-slash mb-1 text-base"></i><span>空き枠</span>
                            </div>
                        </div>
                    `;
                }
            }

            nanbanSectionHTML = `
                <div class="mb-6 border-2 border-amber-500/60 rounded-xl p-4 bg-gradient-to-br from-amber-950/30 via-gray-900/70 to-gray-900/50 shadow-[0_0_20px_rgba(245,158,11,0.15)]">
                    <div class="text-md font-bold text-white mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 pb-2">
                        <span class="flex items-center space-x-2">
                            <i class="fa-solid fa-crown text-amber-400"></i>
                            <span>南蛮太守 配置（5枠 / 1.0〜3.0コスト温存・高コスト優先・コスト0消費・拠点縛り無視）</span>
                        </span>
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="text-xs font-mono bg-amber-950 text-amber-300 border border-amber-400/50 font-extrabold px-2.5 py-0.5 rounded shadow">
                                南蛮太守パッシブ合計: +${SharedDB.formatBuffNum(setup.nanbanPassiveTotal)}%
                            </span>
                            <span class="text-xs font-mono bg-amber-500 text-black font-extrabold px-2.5 py-0.5 rounded shadow">
                                太守節約コスト: ${setup.nanbanSavedCost.toFixed(1)}C 分（実質タダ配置）
                            </span>
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                        ${taishuSlotsHTML}
                    </div>
                </div>
            `;
        }

        var extraBadges = '';
        if (setup.isNanbanMode) {
            extraBadges += '<span class="bg-amber-500 text-black text-[10px] font-extrabold px-2 py-0.5 rounded shadow">南蛮モード (太守5枠)</span>';
        }
        if (setup.elevation === 'HIGHLAND') {
            extraBadges += '<span class="bg-amber-600 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow">高地 ×1.2</span>';
        } else {
            extraBadges += '<span class="bg-gray-700 text-gray-200 text-[10px] font-bold px-2 py-0.5 rounded shadow">標高: 通常 ×1.0</span>';
        }
        if (isDefBuff10) {
            extraBadges += '<span class="bg-sky-600 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow">課金 ×1.1</span>';
        }
        if (setup.goBuff > 0) extraBadges += '<span class="bg-cyan-700 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow">伍 +' + setup.goBuff + '%</span>';
        if (setup.dmgReduceSum > 0) extraBadges += '<span class="bg-indigo-700 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow">被ダメ-' + setup.dmgReduceSum + '%</span>';

        var kyotenSlotsHTML = '';
        for (var ki = 0; ki < 9; ki++) {
            kyotenSlotsHTML += renderActiveSlotHTML('k' + ki, (ki + 3) + '. 拠点' + (ki + 1), ki < setup.maxKyotenNaisei);
        }

        area.className = "space-y-6 animate-flash";
        area.innerHTML = `
            <div class="bg-sangoku-dark border border-sangoku-cardBorder p-5 rounded-xl shadow-lg mb-6">
                <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6 border-b border-gray-800 pb-5">
                    <div class="lg:col-span-6 flex flex-col justify-between">
                        <div>
                            <div class="flex flex-wrap items-center gap-1.5 mb-2">
                                <span class="bg-sky-600 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow">兵士防御計算結果 (Ver. 2.14a)</span>
                                <span class="bg-gray-800 border border-gray-600 text-amber-300 text-[10px] font-bold px-2 py-0.5 rounded">有効内政枠: 本拠${setup.maxHonkyoNaisei} + 拠点${setup.maxKyotenNaisei}</span>
                                ${extraBadges}
                                <h3 class="text-lg font-bold text-white ml-1">【防衛拠点: <span class="${baseColor}">${baseLabel}</span>】</h3>
                            </div>
                            <div class="text-xs text-gray-300 font-mono space-y-1.5 bg-black/40 p-3 rounded-lg border border-gray-800">
                                <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span>総兵数: <b class="text-white">${setup.troopCount.toLocaleString()}</b></span>
                                    <span>標高: <b class="${setup.elevation === 'HIGHLAND' ? 'text-amber-300' : 'text-gray-200'}">${setup.elevation === 'HIGHLAND' ? '高地 (×1.2)' : '通常 (×1.0)'}</b></span>
                                </div>
                                <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
                                    <div>総兵士防御バフ: <span class="text-sky-400 font-bold">+${SharedDB.formatBuffNum(setup.finalTroopMult)}%</span></div>
                                    <div>総武将防御バフ: <span class="text-emerald-400 font-bold">+${SharedDB.formatBuffNum(setup.finalGenMult)}%</span></div>
                                </div>
                            </div>
                        </div>

                        <div class="mt-3 text-right bg-black/70 p-3.5 rounded-xl border border-gray-700 shadow-inner">
                            <div class="text-xs text-gray-400 mb-0.5">代表トータル防御力（${setup.elevation === 'HIGHLAND' ? '高地 ×1.2 適用後' : '通常 ×1.0'}）</div>
                            <div class="text-2xl font-bold text-amber-300 font-mono">${setup.finalTotalDefense.toLocaleString()}</div>
                            <div class="text-[10px] text-gray-400 mt-1 font-mono">
                                兵防(${setup.troopDefense.toLocaleString()}) + 将防(${setup.genDefense.toLocaleString()})
                            </div>
                        </div>
                    </div>

                    <div class="lg:col-span-6 bg-black/85 border border-gray-700 rounded-xl p-3.5 shadow-inner">
                        <div class="flex items-center justify-between border-b border-gray-700 pb-2 mb-2">
                            <div class="flex items-center space-x-2 text-xs font-bold text-white">
                                <i class="fa-solid fa-shield-halved text-sky-400"></i>
                                <span>兵士 防御（7兵科別・将防込）</span>
                            </div>
                            <span class="text-[10px] text-sky-300 font-mono">${setup.elevation === 'HIGHLAND' ? '高地 ×1.2 反映済み' : '攻撃兵科ごとの防御力'}</span>
                        </div>
                        <div class="space-y-1">
                            ${def7RowsHTML}
                        </div>
                    </div>
                </div>

                <div class="mb-6 bg-black/30 border border-gray-800 rounded-lg p-3">
                    <div class="text-xs font-bold text-sky-300 mb-2"><i class="fa-solid fa-list-ol mr-1"></i>8兵種別 基礎防御力内訳（合計兵防: ${setup.troopDefense.toLocaleString()}）</div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
                        ${troop8RowsHTML}
                    </div>
                </div>

                ${nanbanSectionHTML}

                <div class="mb-6 border border-gray-700 rounded-lg p-4 bg-gray-900/50">
                    <div class="text-md font-bold text-white mb-2 flex justify-between border-b border-gray-700 pb-2">
                        <span><i class="fa-solid fa-chess-rook text-amber-500 mr-2"></i>本拠・塔 デッキ配置（有効内政枠: ${setup.maxHonkyoNaisei} / 2）</span>
                        <span class="text-xs font-mono ${setup.honkyoCost > setup.honkyoLimit ? 'text-red-400' : 'text-gray-300'} font-bold">表コスト: ${setup.honkyoCost.toFixed(1)} / ${setup.honkyoLimit.toFixed(1)}</span>
                    </div>
                    <div class="text-xs text-sky-400 mb-2"><i class="fa-solid fa-hand-pointer mr-1"></i>内政セット枠 (手動)</div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                        ${renderActiveSlotHTML('h0', '1. 本拠', 0 < setup.maxHonkyoNaisei)}
                        ${renderActiveSlotHTML('h1', '2. 塔', 1 < setup.maxHonkyoNaisei)}
                    </div>
                    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400 mb-1">
                        <span><i class="fa-solid fa-bolt mr-1"></i>本拠デッキ空き枠 (自動・パッシブ: ${setup.chosenBasePassives.length}枚)</span>
                        <span class="font-mono text-sky-300 font-bold">パッシブ合計: +${SharedDB.formatBuffNum(setup.hPassiveTotal)}%</span>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 mb-4">${renderCardListHTML(setup.chosenBasePassives, false)}</div>
                    <div class="mt-4 border-t border-gray-700 pt-2 flex justify-between text-xs text-purple-400 mb-1">
                        <span><i class="fa-solid fa-shield-halved mr-1"></i>裏・警護デッキ (${setup.chosenBaseGuards.length}枚)</span>
                        <span class="font-mono text-gray-400 font-bold">裏コスト: ${setup.honkyoGuardCost.toFixed(1)} / ${setup.honkyoLimit.toFixed(1)}</span>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">${renderCardListHTML(setup.chosenBaseGuards, true)}</div>
                </div>

                <div class="border border-gray-700 rounded-lg p-4 bg-gray-900/50">
                    <div class="text-md font-bold text-white mb-2 flex justify-between border-b border-gray-700 pb-2">
                        <span><i class="fa-solid fa-tents text-sky-400 mr-2"></i>拠点＋ デッキ配置（生存内政枠: ${setup.maxKyotenNaisei} / 9拠点）</span>
                        <span class="text-xs font-mono ${setup.kyotenCost > setup.kyotenLimit ? 'text-red-400' : 'text-gray-300'} font-bold">表コスト: ${setup.kyotenCost.toFixed(1)} / ${setup.kyotenLimit.toFixed(1)}</span>
                    </div>
                    <div class="text-xs text-sky-400 mb-2"><i class="fa-solid fa-hand-pointer mr-1"></i>内政セット枠 (手動・全拠点有効スキルのみ配置)</div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
                        ${kyotenSlotsHTML}
                    </div>
                    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400 mb-1">
                        <span><i class="fa-solid fa-bolt mr-1"></i>拠点＋デッキ空き枠 (自動・パッシブ: ${setup.chosenSubPassives.length}枚)</span>
                        <span class="font-mono text-sky-300 font-bold">パッシブ合計: +${SharedDB.formatBuffNum(setup.kPassiveTotal)}%</span>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 mb-4">${renderCardListHTML(setup.chosenSubPassives, false)}</div>
                    <div class="mt-4 border-t border-gray-700 pt-2 flex justify-between text-xs text-purple-400 mb-1">
                        <span><i class="fa-solid fa-shield-halved mr-1"></i>裏・警護デッキ (${setup.chosenSubGuards.length}枚)</span>
                        <span class="font-mono text-gray-400 font-bold">裏コスト: ${setup.kyotenGuardCost.toFixed(1)} / ${setup.kyotenLimit.toFixed(1)}</span>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">${renderCardListHTML(setup.chosenSubGuards, true)}</div>
                </div>
            </div>
        `;
    }

    return {
        run: run,
        TROOPS_8: DEF_8_TROOPS,
        on8TroopInputChange: function() {
            fastUpdateDefMultiplier();
        },
        setElevation: function(val) {
            defElevation = (val === 'HIGHLAND') ? 'HIGHLAND' : 'NORMAL';
            syncElevationUI();
            fastUpdateDefMultiplier();
        },
        toggleElevation: function() {
            defElevation = (defElevation === 'HIGHLAND') ? 'NORMAL' : 'HIGHLAND';
            syncElevationUI();
            fastUpdateDefMultiplier();
        },
        changeAdjutantMode: function(val) { defAdjutantMode = val; run(true); },
        setNanbanMode: function(val) {
            isNanbanMode = Boolean(val);
            var btnOff = document.getElementById('btnDefNanbanOff');
            var btnOn = document.getElementById('btnDefNanbanOn');
            var lbl = document.getElementById('labelDefNanbanStatus');
            if (isNanbanMode) {
                if (btnOff) btnOff.className = "px-3 py-1.5 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
                if (btnOn) btnOn.className = "px-3 py-1.5 text-xs font-bold rounded-lg transition bg-amber-500 text-black shadow cursor-pointer";
                if (lbl) lbl.innerHTML = '<span class="text-amber-400 font-bold">ON（南蛮太守 5枠有効・コスト0・拠点縛り無視）</span>';
            } else {
                if (btnOff) btnOff.className = "px-3 py-1.5 text-xs font-bold rounded-lg transition bg-sky-600 text-white shadow cursor-pointer";
                if (btnOn) btnOn.className = "px-3 py-1.5 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
                if (lbl) lbl.textContent = "通常防衛モード（南蛮太守枠なし）";
            }
            run(true);
        },
        setNaiseiPreset: function(hCount, kCount) {
            var elH = document.getElementById('defHonkyoNaiseiSlots');
            var elK = document.getElementById('defKyotenNaiseiSlots');
            if (elH) elH.value = String(hCount);
            if (elK) elK.value = String(kCount);
            run(true);
        },
        updateMatchup: function() {
            fastUpdateDefMultiplier();
        },
        setBuff10: function(val) {
            isDefBuff10 = val;
            var btnOff = document.getElementById('btnDefBuff10Off');
            var btnOn = document.getElementById('btnDefBuff10On');
            var lbl = document.getElementById('labelDefBuff10Status');
            if (val) {
                if (btnOff) btnOff.className = "py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
                if (btnOn) btnOn.className = "py-1 text-xs font-bold rounded-lg transition bg-sky-600 text-white shadow cursor-pointer";
                if (lbl) lbl.innerHTML = '<span class="text-sky-400 font-bold">ON (×1.1)</span>';
            } else {
                if (btnOff) btnOff.className = "py-1 text-xs font-bold rounded-lg transition bg-gray-700 text-white shadow cursor-pointer";
                if (btnOn) btnOn.className = "py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
                if (lbl) lbl.textContent = "OFF (×1.0)";
            }
            fastUpdateDefMultiplier();
        },
        setGoEnabled: function(val) {
            isDefGoEnabled = val;
            var btnOff = document.getElementById('btnDefGoOff');
            var btnOn = document.getElementById('btnDefGoOn');
            var lbl = document.getElementById('labelDefGoStatus');
            var input = document.getElementById('optDefGoBuff');
            var currentVal = SharedDB.safeNum(input && input.value, defGoBuffValue);
            if (val) {
                if (btnOff) btnOff.className = "py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
                if (btnOn) btnOn.className = "py-1 text-xs font-bold rounded-lg transition bg-cyan-600 text-white shadow cursor-pointer";
                if (lbl) lbl.innerHTML = '<span class="text-cyan-400 font-bold">ON (+' + currentVal + '%)</span>';
            } else {
                if (btnOff) btnOff.className = "py-1 text-xs font-bold rounded-lg transition bg-gray-700 text-white shadow cursor-pointer";
                if (btnOn) btnOn.className = "py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
                if (lbl) lbl.textContent = "OFF (0%)";
            }
            fastUpdateDefMultiplier();
        },
        updateGoBuff: function(val) {
            defGoBuffValue = SharedDB.safeNum(val, 3000);
            if (isDefGoEnabled) {
                var lbl = document.getElementById('labelDefGoStatus');
                if (lbl) lbl.innerHTML = '<span class="text-cyan-400 font-bold">ON (+' + defGoBuffValue + '%)</span>';
            }
            fastUpdateDefMultiplier();
        }
    };
})();