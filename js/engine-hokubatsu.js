// ========================================================
// 【北伐統合デッキ計算エンジン】js/engine-hokubatsu.js (Ver. 2.15a)
// 役割：北伐引率・単騎統合デッキ最適化、引率エースを戦斧兵(斧)5人・大錘兵(錘)5人へ完全分離選出＆表示、憤帝撃系「守備側の錘兵科/斧兵科にダメージ」文言による兵科誤判定バグ修正、速度掩護陣・前後衛への攻:スキル/強襲スキル/非パッシブ誤選出修正、不要バナー削除、兵科限定バフ判定、副将覚醒無効化＆コスト変動、主将コピースキル、檄令・雷令＆覇超覇補正対応、天候・号令対応
// ========================================================
window.HokubatsuEngine = (function() {
    var isBuff10 = false;
    var currentWeather = 'SUN'; // 'SUN'(晴) | 'CLOUD'(曇) | 'SNOW'(雪) | 'RAIN'(雨)

    // 北伐号令状態
    var isSoloGoEnabled = true;
    var soloGoBuffValue = 7000;      // 武将突撃の号令（最大7000%）

    var isLeadGo1Enabled = true;
    var leadGo1BuffValue = 5500;     // 兵士突撃の号令（最大5500%）

    var isLeadGo2Enabled = true;
    var leadGo2BuffValue = 5500;     // 北伐・兵士突撃の号令（最大5500%）

    var currentHokuSetup = null;
    var activeSubView = 'LEAD';
    var HOKUBATSU_TROOP_COUNT = 100000;

    var WEATHER_META = {
        'SUN':   { label: '晴', activeCls: 'bg-amber-500 text-black font-extrabold shadow' },
        'CLOUD': { label: '曇', activeCls: 'bg-gray-500 text-white font-extrabold shadow' },
        'SNOW':  { label: '雪', activeCls: 'bg-cyan-400 text-black font-extrabold shadow' },
        'RAIN':  { label: '雨', activeCls: 'bg-blue-500 text-white font-extrabold shadow' }
    };
    var WEATHER_ORDER = ['SUN', 'CLOUD', 'SNOW', 'RAIN'];

    // 一般武将を副将にセットした際のレアリティ別スキル発動倍率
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

    function getCardSoldierKeyHoku(c) {
        if (!c || typeof c !== 'object') return '';
        if (c.soldierKey) return c.soldierKey;
        var info = SharedDB.normalizeSoldierType(c.soldierType, c);
        c.soldierKey = info.key;
        c.soldierLabel = info.label;
        c.soldierType = info.raw;
        return info.key;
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
        var topTxt = String(fk.name || '') + ' ' + String(fk.label || '') + ' ' + String(fk.description || '') + ' ' + (inf ? String(inf.label || '') : '');
        if (hasTeisenKeywordInText(topTxt)) return true;
        if (Array.isArray(fk.skills)) {
            for (var i = 0; i < fk.skills.length; i++) {
                var sk = fk.skills[i];
                if (!sk) continue;
                var skTxt = String(sk.name || '') + ' ' + String(sk.description || '');
                if (hasTeisenKeywordInText(skTxt)) return true;
            }
        }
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

    function getKakuseiMult(card) {
        return SharedDB.getKakuseiMultiplier(card);
    }

    // 副次効果（守備側の特定兵科へのダメージ効果など）を除去し、バフ対象判定の誤爆を防ぐ
    function stripSecondaryDamageClauses(text) {
        if (!text) return '';
        return String(text)
            .replace(/確率[0-9\.]+[%％][^。]*?ダメージ(?:\([^)]*\)|（[^）]*）)?/g, ' ')
            .replace(/守備側の[^\s、。]*?(?:武将|兵士|兵科)[^\s、。]*/g, ' ');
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
            if (isSun && /(?:晴天候|晴天|晴の時|天候が晴)/.test(c)) {
                matchedWeather = true;
            }
            if (isBad && /(?:荒天|陰天|悪天候|(?:[曇雨雪][、・\/／\s]+){1,2}[曇雨雪])/.test(c)) {
                matchedWeather = true;
            }
            if (weatherObj === 'RAIN' && /(?:雨天候|雨天|雨の時|天候が雨)/.test(c)) {
                matchedWeather = true;
            }
            if (weatherObj === 'CLOUD' && /(?:曇天候|曇天|曇の時|天候が曇)/.test(c)) {
                matchedWeather = true;
            }
            if (weatherObj === 'SNOW' && /(?:雪天候|雪天|雪の時|天候が雪)/.test(c)) {
                matchedWeather = true;
            }
            if (!matchedWeather) continue;

            var hasTarget = (c.indexOf(targetStat) !== -1) || (c.indexOf('効果') !== -1) || (c.indexOf('威力') !== -1);
            var hasOtherStat = /(?:討伐ゲージ|経験値|資源|知力)/.test(c) ||
                               (targetStat === '攻撃' && (c.indexOf('防御') !== -1 || c.indexOf('移動速度') !== -1 || c.indexOf('移速') !== -1) && c.indexOf('攻撃') === -1) ||
                               (targetStat === '移動速度' && (c.indexOf('攻撃') !== -1 || c.indexOf('防御') !== -1) && c.indexOf('移動速度') === -1 && c.indexOf('移速') === -1);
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

    function checkHokuAdjutantSafe(masterCard, fkCard, mirrorInfo, usedAdjutantCost, remSlots, remMaxFk) {
        if (!masterCard || !fkCard) return { ok: false, rate: 0 };
        var mRarity = String(masterCard.rarity || 'SL').toUpperCase();
        var fkRarity = String(fkCard.rarity || 'C').toUpperCase();
        var mOrigCost = SharedDB.safeNum(masterCard.originalCost !== undefined ? masterCard.originalCost : masterCard.cost, 4.5);
        var fkCost = SharedDB.safeNum(fkCard.cost, 0);
        var maxFkCost = SharedDB.safeNum(masterCard.maxFukushoCost, 0);
        var curUsedCost = SharedDB.safeNum(usedAdjutantCost, 0);
        var mCountry = String(masterCard.country || '').trim();

        var mRarityVal = SharedDB.RARITY_ORDER[mRarity] || 1;
        var fkRarityVal = SharedDB.RARITY_ORDER[fkRarity] || 1;

        if (fkRarityVal > mRarityVal) return { ok: false, rate: 0 };
        if (fkCost > mOrigCost + 1e-6) return { ok: false, rate: 0 };
        if (curUsedCost + fkCost > maxFkCost + 1e-6) return { ok: false, rate: 0 };

        var st = SharedDB.getAdjutantStatusEffect(fkCard, mirrorInfo);

        var costFitBonus = 0;
        if (remSlots === 2 && remMaxFk >= 1.99 && remMaxFk <= 2.51) {
            costFitBonus = (fkCost <= 1.0 + 1e-6) ? 6000 : -2000;
        } else {
            costFitBonus = fkCost * 250;
        }

        if (mirrorInfo) {
            if (fkRarity !== mRarity) return { ok: false, rate: 0 };
            if (String(mirrorInfo.rarity || 'SL').toUpperCase() !== mRarity) return { ok: false, rate: 0 };

            var buBonusScore = st.atkBonus * 2;
            var effRate = SharedDB.calcAdjutantEffectiveCopyRate(masterCard, fkCard, mirrorInfo);
            var dispLabel = formatMirrorLabelWithCost(mirrorInfo, effRate);

            if (mirrorInfo.type === 'senkyo') {
                if (mRarity !== 'SL') return { ok: false, rate: 0 };
                return { ok: true, rate: effRate, atkBonus: st.atkBonus, defBonus: st.defBonus, spdBonus: st.spdBonus, label: dispLabel, score: 500000 + buBonusScore + mOrigCost * 10000 + costFitBonus };
            } else if (mirrorInfo.type === 'musume_renkyo') {
                if (SharedDB.isFemaleOrOtherBusho && SharedDB.isFemaleOrOtherBusho(masterCard)) {
                    return { ok: true, rate: effRate, atkBonus: st.atkBonus, defBonus: st.defBonus, spdBonus: st.spdBonus, label: dispLabel, score: 300000 + buBonusScore + effRate * 1000 + costFitBonus };
                }
                return { ok: false, rate: 0 };
            } else if (mirrorInfo.type === 'renkyo') {
                if (mCountry && mCountry !== '改' && mCountry === mirrorInfo.force) {
                    return { ok: true, rate: effRate, atkBonus: st.atkBonus, defBonus: st.defBonus, spdBonus: st.spdBonus, label: dispLabel, score: 300000 + buBonusScore + effRate * 1000 + costFitBonus };
                }
                return { ok: false, rate: 0 };
            } else if (mirrorInfo.type === 'meikyo') {
                return { ok: true, rate: effRate, atkBonus: st.atkBonus, defBonus: st.defBonus, spdBonus: st.spdBonus, label: dispLabel, score: 100000 + buBonusScore + effRate * 1000 + costFitBonus };
            }
            return { ok: false, rate: 0 };
        } else {
            return {
                ok: true,
                rate: 0,
                atkBonus: st.atkBonus,
                defBonus: st.defBonus,
                spdBonus: st.spdBonus,
                label: (st.isBu ? '[武]' : st.isEi ? '[鋭]' : '') + '一般副将',
                score: 10000 + (st.spdBonus * 50) + (st.atkBonus * 2) + costFitBonus
            };
        }
    }

    function parseHokuSkill(skill, targetTroopData, weatherObj, targetSoldierKey) {
        var empty = {
            tMult: 0, gMult: 0, speedPct: 0, troopSpeedPct: 0,
            supportTMult: 0, supportGMult: 0, supportSpeedPct: 0, supportTroopSpeedPct: 0,
            rawGekirei: 0, rawRairei: 0,
            isPassive: false, isManualSupport: false, isAttackLead: false, isSupportAura: false,
            isGekirei: false, isRairei: false, mustBeSameBase: true
        };
        if (!skill || typeof skill !== 'object') return empty;
        var name = String(skill.name || '').trim();
        var rawDesc = String(skill.description || '').trim();

        if (name.indexOf('覚:') === 0 || name.indexOf('副覚:') === 0 || name.indexOf('覚醒') !== -1) return empty;
        if (isDuelSkill(skill)) return empty;

        var normDesc = rawDesc.replace(/(\d),(\d{3})/g, '$1$2');
        var full = (normDesc + ' ' + name).trim();
        if (!full) return empty;

        // 強襲時のみ発動するスキルは北伐の通常出兵・掩護陣では対象外
        if (normDesc.indexOf('強襲時') !== -1) return empty;

        // 副次ダメージ文言（「確率〜で守備側の錘兵科武将1体に〜ダメージ」等）を除去した対象判定用テキスト
        var cleanDesc = stripSecondaryDamageClauses(normDesc);

        var res = Object.assign({}, empty);

        var hasExplicitManual = /(?:スキル使用中|スキル発動時|発動すると|一定時間|勅令|襲令|斗魂令|号令|戦陣|極意)/.test(normDesc) &&
                                normDesc.indexOf('自動で発動') === -1 && normDesc.indexOf('自動発動') === -1;

        if (!hasExplicitManual && (
            full.indexOf('自動で発動') !== -1 ||
            full.indexOf('自動発動') !== -1 ||
            full.indexOf('パッシブ') !== -1 ||
            full.indexOf('警悟') !== -1
        )) {
            res.isPassive = true;
        }
        if (name.indexOf('檄令') !== -1 || normDesc.indexOf('主将の攻撃力が増加') !== -1 || normDesc.indexOf('全武将の攻撃力が増加') !== -1) {
            res.isGekirei = true;
            res.isPassive = true;
        }
        if (name.indexOf('雷令') !== -1 || normDesc.indexOf('全武将の移動速度が増加') !== -1) {
            res.isRairei = true;
            res.isPassive = true;
        }

        var hasExplicitBaseBind = (
            normDesc.indexOf('セットした拠点') !== -1 ||
            normDesc.indexOf('この武将をセットした拠点') !== -1 ||
            normDesc.indexOf('所属拠点が同一') !== -1
        );
        var isAllBases = !hasExplicitBaseBind && (
            normDesc.indexOf('自拠点') !== -1 ||
            normDesc.indexOf('全ての自拠点') !== -1 ||
            normDesc.indexOf('すべての自拠点') !== -1 ||
            normDesc.indexOf('全拠点') !== -1 ||
            normDesc.indexOf('全ての拠点') !== -1 ||
            normDesc.indexOf('北伐') !== -1
        );
        res.mustBeSameBase = !isAllBases;

        var isAttackPrefix = (name.indexOf('攻:') === 0 || name.indexOf('副攻:') === 0 || name.indexOf('攻防:') === 0 || name.indexOf('副攻防:') === 0);
        var isDefPrefix = (name.indexOf('防:') === 0 || name.indexOf('副防:') === 0);
        var isVarPrefix = (name.indexOf('変:') === 0 || name.indexOf('副変:') === 0);

        if (isAttackPrefix) res.isAttackLead = true;
        if (isDefPrefix && !res.isPassive) res.isManualSupport = true;

        var isSelfOnlyText = /(?:自身の攻撃力|この武将の攻撃力|全滅時も発動)/.test(normDesc);
        var hasSupportAuraText = /(?:出兵する|出兵中の|自拠点|全拠点|全ての拠点|セットした拠点|檄令|雷令|王威令|覇王令|王駿令|白龍令|王鹵令|王療令|王叛令|劫略令|療略令|寇掠令|覇道令|神攻令|勅令|襲令|斗魂令)/.test(full);
        res.isSupportAura = !isAttackPrefix && !isSelfOnlyText && (isDefPrefix || isVarPrefix || res.isGekirei || res.isRairei || hasSupportAuraText);

        var isGenCompatible = SharedDB.isGeneralCompatibleWithSkillText(cleanDesc, targetSoldierKey);

        var wAtkMult = calcWeatherMultSafe(cleanDesc, weatherObj, '攻撃');
        var wSpdMult = calcWeatherMultSafe(cleanDesc, weatherObj, '移動速度');

        var mSpd = cleanDesc.match(/(?:移動速度|移速)[がをのは]?([0-9\.]+)[%％]/);
        if (mSpd) {
            var spVal = parseFloat(mSpd[1]) * wSpdMult;
            var affectsAllTroopsSpd = /(?:全兵|全ての兵士|すべての兵士|全軍|全兵科)/.test(cleanDesc);
            if (res.isPassive || res.isAttackLead) {
                if (isGenCompatible) res.speedPct = spVal;
                if (affectsAllTroopsSpd) {
                    res.troopSpeedPct = spVal;
                }
            }
            if (res.isPassive && res.isSupportAura) {
                if (isGenCompatible) res.supportSpeedPct = spVal;
                if (affectsAllTroopsSpd) {
                    res.supportTroopSpeedPct = spVal;
                }
            }
        }

        // 対象兵種一致チェック（副次ダメージ文言除去後の cleanDesc で厳密判定）
        var troopComp = false;
        if (targetTroopData) {
            var words = ['全兵士', '全ての兵士', 'すべての兵士', '全軍', '全兵科', '全拠点', '全兵', targetTroopData.name, targetTroopData.base, targetTroopData.sub];
            if (targetTroopData.type === '天兵') words.push('天兵', '天兵科');
            else if (targetTroopData.type === '鋭兵') words.push('鋭兵', '鋭兵科');
            else if (targetTroopData.type === '上級兵') words.push('上級兵', '上級兵科');

            troopComp = words.some(function(w) { return cleanDesc.indexOf(w) !== -1; });
            if (troopComp && cleanDesc.indexOf('天兵を除く') !== -1 && targetTroopData.type === '天兵') {
                troopComp = false;
            }
            if (troopComp && cleanDesc.indexOf('兵士を除く') !== -1) {
                troopComp = false;
            }
        } else {
            troopComp = /(?:全兵士|全ての兵士|すべての兵士|全軍|全兵科|全拠点|全兵)/.test(cleanDesc);
        }

        var tMult = 0, gMult = 0;
        var mAll = cleanDesc.match(/(?:全兵士|全ての兵士|すべての兵士|全軍|全兵科|全拠点|全兵|[^\s、。]+兵)[、，・,\/\s]+(?:[^\s、。]+科)?武将.*?攻撃(?:力)?[がをのは]?([0-9\.]+)[%％]/);
        if (mAll) {
            if (troopComp) tMult = parseFloat(mAll[1]);
            if (isGenCompatible) gMult = parseFloat(mAll[1]);
        } else {
            if (isGenCompatible) {
                var mGen = cleanDesc.match(/(?:全武将|[^\s、。・]*?科武将|武将|自身).*?攻撃(?:力)?[がをのは]?([0-9\.]+)[%％]/);
                if (mGen) gMult = parseFloat(mGen[1]);
            }

            if (troopComp) {
                var mTr = cleanDesc.match(/(?<!武将の)攻撃(?:力)?[がをのは]?([0-9\.]+)[%％]/);
                if (mTr) {
                    tMult = parseFloat(mTr[1]);
                    if (gMult === 0 && isGenCompatible && cleanDesc.indexOf('全軍') !== -1) gMult = tMult;
                }
            }
            if (isAttackPrefix && tMult === 0 && gMult === 0 && isGenCompatible) {
                var mSingle = cleanDesc.match(/攻撃(?:力)?[がをのは]?([0-9\.]+)[%％]/);
                if (mSingle) gMult = parseFloat(mSingle[1]);
            }
        }

        var mExtra = cleanDesc.match(/更に.*?攻撃(?:力)?[がをのは]?([0-9\.]+)[%％]/);
        if (mExtra) {
            var exV = parseFloat(mExtra[1]);
            var okWeather = true;
            if ((cleanDesc.indexOf('晴天候') !== -1 || cleanDesc.indexOf('晴天') !== -1) && weatherObj !== 'SUN') okWeather = false;
            if ((cleanDesc.indexOf('曇') !== -1 || cleanDesc.indexOf('雨') !== -1 || cleanDesc.indexOf('雪') !== -1 || cleanDesc.indexOf('荒天') !== -1 || cleanDesc.indexOf('陰天') !== -1 || cleanDesc.indexOf('悪天候') !== -1) && ['CLOUD', 'RAIN', 'SNOW'].indexOf(weatherObj) === -1) okWeather = false;
            if (okWeather) {
                if (tMult > 0) tMult += exV;
                if (gMult > 0) gMult += exV;
            }
        }

        res.tMult = tMult * wAtkMult;
        res.gMult = gMult * wAtkMult;

        if (res.isSupportAura) {
            res.supportTMult = res.tMult;
            res.supportGMult = res.gMult;
        }
        return res;
    }

    function evaluateCardHoku(card, targetTroopData, masterRarity, masterCost, excludeSubSkills, weatherObj, targetSoldierKey) {
        var skills = (card && card.skills) || [];
        var w = weatherObj || currentWeather || 'SUN';
        var empty = {
            tMult: 0, gMult: 0, speedPct: 0, troopSpeedPct: 0,
            supportTMult: 0, supportGMult: 0, supportSpeedPct: 0, supportTroopSpeedPct: 0,
            firstTMult: 0, firstGMult: 0, firstSpeedPct: 0, firstTroopSpeedPct: 0,
            firstSupportTMult: 0, firstSupportGMult: 0, firstSupportSpeedPct: 0, firstSupportTroopSpeedPct: 0,
            rawGekirei: 0, firstGekirei: 0, rawRairei: 0, firstRairei: 0,
            isAttackLead: false, isManualSupport: false, isPassiveSupport: false,
            isPassiveFirstSpeed: false,
            isGekirei: false, isRairei: false, mustBeSameBase: true, weather: w
        };
        if (skills.length === 0) return empty;

        var tMasterRar = masterRarity || 'SL';
        var isHa = SharedDB.isHaBusho(card);
        var hasFukushoArr = Array.isArray(card.fukusho) && card.fukusho.length > 0;
        var shouldStripAdjSkills = Boolean(excludeSubSkills || hasFukushoArr);
        var kMultSelf = getKakuseiMult(card);

        var s0 = skills[0];
        var p0 = parseHokuSkill(s0, targetTroopData, w, targetSoldierKey);
        var gk0 = (!isDuelSkill(s0)) ? SharedDB.getGekireiBonus(s0, card, masterCost, tMasterRar) : { bonus: 0, series: null };
        var rr0 = (!isDuelSkill(s0)) ? HokubatsuDB.getRaireiSpeedBonus(s0, tMasterRar) : { addSpeed: 0, baseSpeed: 0, series: null };

        var baseGk = (gk0 && gk0.bonus) || 0;
        var baseRr = (rr0 && rr0.addSpeed) || 0;
        var firstIsPassiveSpd = Boolean(p0.isPassive && p0.isSupportAura && (p0.supportSpeedPct > 0 || p0.supportTroopSpeedPct > 0 || baseRr > 0));

        // 覇カード以外は手動アクティブ攻撃スキルを最大1つのみ同時発動（パッシブ・自己鏡は全加算）
        var passiveTSum = 0, passiveGSum = 0, mirrorTSum = 0, mirrorGSum = 0;
        var activeAttackList = [];
        var spdSum = 0, tSpdSum = 0;
        var supTSum = p0.supportTMult;
        var supGSum = p0.supportGMult;
        var supSpdSum = p0.supportSpeedPct;
        var supTSpdSum = p0.supportTroopSpeedPct;
        var gkSum = baseGk;
        var rrSum = baseRr;

        if (p0.isAttackLead && !p0.isPassive) {
            activeAttackList.push({ tMult: p0.tMult, gMult: p0.gMult, speedPct: p0.speedPct, troopSpeedPct: p0.troopSpeedPct });
        } else {
            passiveTSum += p0.tMult;
            passiveGSum += p0.gMult;
            spdSum += p0.speedPct;
            tSpdSum += p0.troopSpeedPct;
        }

        for (var idx = 1; idx < skills.length; idx++) {
            var sk = skills[idx];
            if (!sk || typeof sk !== 'object') continue;
            var sName = String(sk.name || '').trim();

            if (sName.indexOf('覚:') === 0 || sName.indexOf('副覚:') === 0 || sName.indexOf('覚醒') !== -1) continue;
            if (isDuelSkill(sk)) continue;

            var isFromAdj = (sName.indexOf('副:') === 0 || sName.indexOf('副変:') === 0 || sName.indexOf('副攻:') === 0 || sName.indexOf('副防:') === 0 || sName.indexOf('副ﾃﾞｭｴﾙ:') === 0);
            if (shouldStripAdjSkills && !isHa && isFromAdj) continue;

            var isSelfMirror = !isFromAdj && (
                sName.indexOf('変:') === 0 ||
                sName.indexOf('主将の') !== -1 ||
                sName.indexOf('明鑑') !== -1 ||
                sName.indexOf('王春の') !== -1 ||
                (sName.indexOf('鏡') !== -1 && sName.indexOf('副将') === -1) ||
                (sName.indexOf('鑑') !== -1 && sName.indexOf('副将') === -1) ||
                (isHa && sName.indexOf('副変:') === 0)
            );

            var pi = parseHokuSkill(sk, targetTroopData, w, targetSoldierKey);
            var gki = SharedDB.getGekireiBonus(sk, card, masterCost, tMasterRar);
            var rri = HokubatsuDB.getRaireiSpeedBonus(sk, tMasterRar);

            if (isSelfMirror) {
                var hasWritten = (pi.tMult > 0 || pi.gMult > 0 || pi.speedPct > 0 || (gki && gki.bonus > 0) || (rri && rri.addSpeed > 0));
                if (!hasWritten) {
                    var rate = SharedDB.getMasterMirrorCopyRate(sk);
                    mirrorTSum += (p0.tMult / kMultSelf) * rate;
                    mirrorGSum += (p0.gMult / kMultSelf) * rate;
                    supTSum += (p0.supportTMult / kMultSelf) * rate;
                    supGSum += (p0.supportGMult / kMultSelf) * rate;
                    if (firstIsPassiveSpd || p0.isAttackLead) {
                        spdSum += (p0.speedPct / kMultSelf) * rate;
                        tSpdSum += (p0.troopSpeedPct / kMultSelf) * rate;
                    }
                    if (firstIsPassiveSpd) {
                        supSpdSum += (p0.supportSpeedPct / kMultSelf) * rate;
                        supTSpdSum += (p0.supportTroopSpeedPct / kMultSelf) * rate;
                    }
                    gkSum += Math.floor(baseGk * rate);
                    rrSum += Math.round((baseRr / kMultSelf) * rate * 10) / 10;
                } else {
                    mirrorTSum += pi.tMult;
                    mirrorGSum += pi.gMult;
                    if (pi.isSupportAura) {
                        supTSum += pi.supportTMult;
                        supGSum += pi.supportGMult;
                    }
                    if (pi.isPassive || pi.isAttackLead || p0.isAttackLead) {
                        spdSum += pi.speedPct;
                        tSpdSum += pi.troopSpeedPct;
                    }
                    if (pi.isPassive && pi.isSupportAura) {
                        supSpdSum += pi.supportSpeedPct;
                        supTSpdSum += pi.supportTroopSpeedPct;
                    }
                    gkSum += (gki && gki.bonus) || 0;
                    rrSum += (rri && rri.addSpeed) || 0;
                }
                continue;
            }

            if (pi.isAttackLead && !pi.isPassive) {
                activeAttackList.push({ tMult: pi.tMult, gMult: pi.gMult, speedPct: pi.speedPct, troopSpeedPct: pi.troopSpeedPct });
            } else {
                passiveTSum += pi.tMult;
                passiveGSum += pi.gMult;
                if (pi.isPassive) {
                    spdSum += pi.speedPct;
                    tSpdSum += pi.troopSpeedPct;
                }
            }

            if (pi.isSupportAura) {
                supTSum += pi.supportTMult;
                supGSum += pi.supportGMult;
            }
            if (pi.isPassive && pi.isSupportAura) {
                supSpdSum += pi.supportSpeedPct;
                supTSpdSum += pi.supportTroopSpeedPct;
            }
            gkSum += (gki && gki.bonus) || 0;
            rrSum += (rri && rri.addSpeed) || 0;
        }

        var activeT = 0, activeG = 0, activeSpd = 0, activeTSpd = 0;
        if (activeAttackList.length > 0) {
            if (isHa) {
                activeAttackList.forEach(function(a) {
                    activeT += a.tMult;
                    activeG += a.gMult;
                    activeSpd += a.speedPct;
                    activeTSpd += a.troopSpeedPct;
                });
            } else {
                activeAttackList.sort(function(a, b) {
                    var scA = targetTroopData ? (a.tMult * 1000 + a.gMult) : (a.gMult * 1000 + a.tMult);
                    var scB = targetTroopData ? (b.tMult * 1000 + b.gMult) : (b.gMult * 1000 + b.tMult);
                    return scB - scA;
                });
                activeT = activeAttackList[0].tMult;
                activeG = activeAttackList[0].gMult;
                activeSpd = activeAttackList[0].speedPct;
                activeTSpd = activeAttackList[0].troopSpeedPct;
            }
        }

        var tSum = passiveTSum + mirrorTSum + activeT;
        var gSum = passiveGSum + mirrorGSum + activeG;
        spdSum += activeSpd;
        tSpdSum += activeTSpd;

        return {
            tMult: tSum,
            gMult: gSum,
            speedPct: spdSum,
            troopSpeedPct: tSpdSum,
            supportTMult: supTSum,
            supportGMult: supGSum,
            supportSpeedPct: supSpdSum,
            supportTroopSpeedPct: supTSpdSum,
            firstTMult: p0.tMult,
            firstGMult: p0.gMult,
            firstSpeedPct: firstIsPassiveSpd ? p0.speedPct : 0,
            firstTroopSpeedPct: firstIsPassiveSpd ? p0.troopSpeedPct : 0,
            firstSupportTMult: p0.supportTMult,
            firstSupportGMult: p0.supportGMult,
            firstSupportSpeedPct: firstIsPassiveSpd ? p0.supportSpeedPct : 0,
            firstSupportTroopSpeedPct: firstIsPassiveSpd ? p0.supportTroopSpeedPct : 0,
            rawGekirei: gkSum,
            firstGekirei: baseGk,
            rawRairei: rrSum,
            firstRairei: baseRr,
            isAttackLead: p0.isAttackLead,
            isManualSupport: p0.isManualSupport,
            isPassiveSupport: (!p0.isAttackLead && !p0.isManualSupport && (supTSum > 0 || supGSum > 0 || gkSum > 0 || supSpdSum > 0 || supTSpdSum > 0 || rrSum > 0)),
            isPassiveFirstSpeed: firstIsPassiveSpd,
            isGekirei: (gkSum > 0),
            isRairei: (rrSum > 0),
            mustBeSameBase: p0.mustBeSameBase,
            weather: w
        };
    }

    function buildGeneralAdjutantCandidateForMaster(gCard, entry, primaryTroop, weatherObj) {
        if (!gCard || SharedDB.isHaBusho(gCard) || SharedDB.isMirrorCard(gCard.name)) return null;
        var skills = gCard.skills || [];
        if (skills.length === 0 || !skills[0]) return null;
        var s0 = skills[0];
        var sName = String(s0.name || '').trim();
        var sDesc = String(s0.description || '').trim();
        if (!sName || sName.indexOf('覚:') === 0 || sName.indexOf('副覚:') === 0 || isDuelSkill(s0)) return null;

        var isAttackOrSelfFirstSkill = (
            sName.indexOf('攻:') === 0 ||
            sName.indexOf('副攻:') === 0 ||
            sName.indexOf('攻防:') === 0 ||
            sName.indexOf('副攻防:') === 0 ||
            /(?:自身の攻撃力|この武将の攻撃力|全滅時も発動|討伐ゲージ|持ち帰る資源|強襲時)/.test(sDesc)
        );

        var isSupportRole = (entry.inLead && entry.leadSlot && entry.leadSlot.role !== 'ACE') ||
                            (entry.inSolo && entry.soloSlot && entry.soloSlot.role !== 'ACE');

        var isInSpeedDeck = (entry.inLead && entry.leadSlot && entry.leadSlot.role === 'SPEED') ||
                            (entry.inSolo && entry.soloSlot && entry.soloSlot.role === 'SPEED');

        if (isAttackOrSelfFirstSkill && (entry.bestRank !== 1 || isSupportRole)) {
            return null;
        }

        var w = weatherObj || currentWeather || 'SUN';
        var adjRatio = getGeneralAdjutantRarityRatio(gCard.rarity);
        var mSoldierKey = entry.card ? getCardSoldierKeyHoku(entry.card) : null;
        var mOrigCost = entry.card ? SharedDB.safeNum(entry.card.originalCost !== undefined ? entry.card.originalCost : entry.card.cost, 4.5) : 4.5;

        var awakeInfo = SharedDB.getAwakeningInfo(gCard);
        var awakeDiv = (awakeInfo.hasAwakening && awakeInfo.isFirstSkillTarget && awakeInfo.multiplier > 1.0) ? awakeInfo.multiplier : 1.0;
        var costRatio = SharedDB.calcCostAdjustedRatio(s0, SharedDB.safeNum(gCard.cost, 4.5), mOrigCost);

        var axeTroop = HokubatsuDB.HOKUBATSU_TROOPS.AXE;
        var hammerTroop = HokubatsuDB.HOKUBATSU_TROOPS.HAMMER;
        var pAxe = parseHokuSkill(s0, axeTroop, w, mSoldierKey);
        var pHam = parseHokuSkill(s0, hammerTroop, w, mSoldierKey);
        var pLead = (primaryTroop && primaryTroop.base === '錘兵') ? pHam : pAxe;
        var pSolo = parseHokuSkill(s0, null, w, mSoldierKey);

        var bestAxeT = ((isSupportRole ? pAxe.supportTMult : pAxe.tMult) / awakeDiv) * adjRatio * costRatio;
        var bestHamT = ((isSupportRole ? pHam.supportTMult : pHam.tMult) / awakeDiv) * adjRatio * costRatio;
        var bestLeadT = (primaryTroop && primaryTroop.base === '錘兵') ? bestHamT : bestAxeT;
        var bestLeadG = ((isSupportRole ? pLead.supportGMult : pLead.gMult) / awakeDiv) * adjRatio * costRatio;
        var bestLeadSpd = (pLead.isPassive && pLead.isSupportAura) ? ((pLead.supportTroopSpeedPct / awakeDiv) * adjRatio * costRatio) : 0;
        var bestSoloG = ((isSupportRole ? pSolo.supportGMult : pSolo.gMult) / awakeDiv) * adjRatio * costRatio;
        var bestSoloSpd = (pSolo.isPassive && pSolo.isSupportAura) ? ((pSolo.supportSpeedPct / awakeDiv) * adjRatio * costRatio) : 0;
        var mustBeSameBase = pLead.mustBeSameBase && pSolo.mustBeSameBase;
        var isPassiveFirst = pLead.isPassive || pSolo.isPassive;

        var gk0 = SharedDB.getGekireiBonus(s0, gCard, mOrigCost, 'SL');
        var rr0 = HokubatsuDB.getRaireiSpeedBonus(s0, 'SL');
        var bestSoloGk = Math.floor(((gk0 && gk0.bonus) || 0) * adjRatio);
        var bestSoloRr = Math.round(((rr0 && rr0.addSpeed) || 0) * adjRatio * 100) / 100;
        if (bestSoloGk > 0 || bestSoloRr > 0) isPassiveFirst = true;

        if (isSupportRole && !isPassiveFirst) return null;

        var genTMult = 0;
        var genGMult = 0;
        var genRaw = 0;
        var labelBadge = '';

        var cleanSName = sName.replace(/^(?:攻防|攻|防|変|副攻|副防|副変):/, '').replace(/LV[0-9]+$/i, '');
        var pctTag = Math.round(adjRatio * 100) + '%';

        if (entry.bestRank === 4 || isInSpeedDeck) {
            if (isAttackOrSelfFirstSkill || !isPassiveFirst) return null;
            if (entry.inLead && entry.leadSlot && entry.leadSlot.role === 'SPEED') {
                genTMult += bestLeadSpd;
            }
            if (entry.inSolo && entry.soloSlot && entry.soloSlot.role === 'SPEED') {
                genGMult += bestSoloSpd;
                genRaw += bestSoloRr;
            }
            if (genTMult <= 0 && genGMult <= 0 && genRaw <= 0) return null;

            if (genRaw > 0) {
                labelBadge = '[副' + pctTag + ']' + cleanSName + ' 雷+' + genRaw;
            } else {
                labelBadge = '[副' + pctTag + ']' + cleanSName + ' 速+' + SharedDB.formatBuffNum(Math.max(genTMult, genGMult)) + '%';
            }

            return {
                card: gCard,
                uniqueId: gCard.uniqueId,
                cardNo: gCard.cardNo,
                genTMult: genTMult,
                genGMult: genGMult,
                genRaw: genRaw,
                label: labelBadge,
                genStats: {
                    leadT: 0, leadAxeT: 0, leadHamT: 0, leadG: 0,
                    leadSpd: (entry.inLead && entry.leadSlot && entry.leadSlot.role === 'SPEED') ? bestLeadSpd : 0,
                    soloG: 0,
                    soloSpd: (entry.inSolo && entry.soloSlot && entry.soloSlot.role === 'SPEED') ? bestSoloSpd : 0,
                    soloGk: 0,
                    soloRr: (entry.inSolo && entry.soloSlot && entry.soloSlot.role === 'SPEED') ? bestSoloRr : 0
                }
            };
        }

        if (entry.bestRank === 1 && !isSupportRole) {
            if (entry.inLead) {
                var targetAceT = (entry.inLeadAxe && !entry.inLeadHam) ? bestAxeT
                               : (entry.inLeadHam && !entry.inLeadAxe) ? bestHamT
                               : Math.max(bestAxeT, bestHamT);
                genTMult += targetAceT;
                genGMult += bestLeadG;
            }
            if (entry.inSolo) {
                genGMult += bestSoloG;
            }
            if (genTMult <= 0 && genGMult <= 0) return null;
            var maxPct = Math.max(genTMult, genGMult);
            labelBadge = '[副' + pctTag + ']' + cleanSName + ' +' + SharedDB.formatBuffNum(maxPct) + '%';
        } else if (entry.bestRank === 2 || entry.bestRank === 3 || isSupportRole) {
            if (isAttackOrSelfFirstSkill) return null;
            if (entry.bestRank === 3 && mustBeSameBase) return null;

            if (entry.inLead) {
                genTMult += bestLeadT;
            }
            if (entry.inSolo) {
                genGMult += bestSoloG;
                genRaw += bestSoloGk;
            }
            if (genTMult <= 0 && genGMult <= 0 && genRaw <= 0) return null;

            if (genTMult > 0) {
                labelBadge = '[副' + pctTag + ']' + cleanSName + ' 兵+' + SharedDB.formatBuffNum(genTMult) + '%';
            } else if (genRaw > 0) {
                labelBadge = '[副' + pctTag + ']' + cleanSName + ' 檄+' + genRaw.toLocaleString();
            } else {
                labelBadge = '[副' + pctTag + ']' + cleanSName + ' 将+' + SharedDB.formatBuffNum(genGMult) + '%';
            }
        }

        return {
            card: gCard,
            uniqueId: gCard.uniqueId,
            cardNo: gCard.cardNo,
            genTMult: genTMult,
            genGMult: genGMult,
            genRaw: genRaw,
            label: labelBadge,
            genStats: {
                leadT: entry.inLead ? bestLeadT : 0,
                leadAxeT: entry.inLead ? bestAxeT : 0,
                leadHamT: entry.inLead ? bestHamT : 0,
                leadG: entry.inLead ? bestLeadG : 0,
                leadSpd: entry.inLead ? bestLeadSpd : 0,
                soloG: entry.inSolo ? bestSoloG : 0,
                soloSpd: entry.inSolo ? bestSoloSpd : 0,
                soloGk: entry.inSolo ? bestSoloGk : 0,
                soloRr: entry.inSolo ? bestSoloRr : 0
            }
        };
    }

    function preAssignTeisenkyoToSupport(supportPools, teisenMirrors, preAssignedMap, usedTeisenIds) {
        if (!teisenMirrors || teisenMirrors.length === 0) return;

        var candidates = [];
        var seenCands = new Set();
        supportPools.forEach(function(pool) {
            pool.forEach(function(item) {
                var c = item.card;
                if (seenCands.has(c.uniqueId)) return;
                var origC = SharedDB.safeNum(c.originalCost !== undefined ? c.originalCost : c.cost, 4.5);
                var maxFk = SharedDB.safeNum(c.maxFukushoCost, 0);
                if (!SharedDB.isHaBusho(c) &&
                    String(c.rarity || '').toUpperCase() === 'SL' &&
                    maxFk >= 4.0 - 1e-6 &&
                    origC > 1.0 + 1e-6) {
                    seenCands.add(c.uniqueId);
                    candidates.push(item);
                }
            });
        });

        candidates.sort(function(a, b) {
            var eqA = cardHasEquippedTeisen(a.card) ? 1 : 0;
            var eqB = cardHasEquippedTeisen(b.card) ? 1 : 0;
            if (eqB !== eqA) return eqB - eqA;

            var kA = getKakuseiMult(a.card);
            var kB = getKakuseiMult(b.card);
            var copyValA = (SharedDB.safeNum(a.firstTMult, 0) + SharedDB.safeNum(a.firstGMult, 0)) / kA + SharedDB.safeNum(a.firstGekirei, 0) * 0.1;
            var copyValB = (SharedDB.safeNum(b.firstTMult, 0) + SharedDB.safeNum(b.firstGMult, 0)) / kB + SharedDB.safeNum(b.firstGekirei, 0) * 0.1;
            var scoreA = (a.effectiveCost - 1.0) * 10000 + copyValA;
            var scoreB = (b.effectiveCost - 1.0) * 10000 + copyValB;
            return scoreB - scoreA;
        });

        var count = Math.min(teisenMirrors.length, candidates.length);
        for (var i = 0; i < count; i++) {
            var targetItem = candidates[i];
            var tMirror = teisenMirrors[i];
            preAssignedMap[targetItem.card.uniqueId] = tMirror;
            usedTeisenIds.add(tMirror.uniqueId);
        }

        supportPools.forEach(function(pool) {
            pool.forEach(function(item) {
                if (preAssignedMap[item.card.uniqueId]) {
                    var kMult = getKakuseiMult(item.card);
                    var bonus100 = (SharedDB.safeNum(item.firstTMult, 0) + SharedDB.safeNum(item.firstGMult, 0)) / kMult;
                    item.effectiveCost = 1.0;
                    item.cost = 1.0;
                    item.hasTeisenkyo = true;
                    item.scoreValue += bonus100 * 0.8;
                }
            });
        });
    }

    function assignUnifiedHokubatsuAdjutants(leadSlots, soloSlots, allMirrorPool, allGeneralPool, preTeisenMap, isReassignMode, primaryTroop, weatherObj) {
        var ROLE_RANK = { 'ACE': 1, 'FRONT': 2, 'BACK': 3, 'SPEED': 4 };

        var uniqueMastersMap = Object.create(null);
        var registerSlot = function(slot, setType) {
            var uid = slot.card.uniqueId;
            var rank = ROLE_RANK[slot.role] || 4;
            if (!uniqueMastersMap[uid]) {
                uniqueMastersMap[uid] = {
                    card: slot.card,
                    bestRank: rank,
                    inLead: false,
                    inLeadAxe: false,
                    inLeadHam: false,
                    inSolo: false,
                    leadSlot: null,
                    soloSlot: null,
                    copyImpactScore: 0
                };
            }
            var entry = uniqueMastersMap[uid];
            if (rank < entry.bestRank) entry.bestRank = rank;
            if (setType === 'LEAD') {
                entry.inLead = true;
                if (slot.aceTroopKey === 'AXE') entry.inLeadAxe = true;
                if (slot.aceTroopKey === 'HAMMER') entry.inLeadHam = true;
                if (!entry.leadSlot || rank < (ROLE_RANK[entry.leadSlot.role] || 4)) {
                    entry.leadSlot = slot;
                } else {
                    entry.leadSlot = Object.assign({}, entry.leadSlot, {
                        firstAxeTMult: Math.max(SharedDB.safeNum(entry.leadSlot.firstAxeTMult, 0), SharedDB.safeNum(slot.firstAxeTMult, 0)),
                        firstHamTMult: Math.max(SharedDB.safeNum(entry.leadSlot.firstHamTMult, 0), SharedDB.safeNum(slot.firstHamTMult, 0)),
                        firstTMult: Math.max(SharedDB.safeNum(entry.leadSlot.firstTMult, 0), SharedDB.safeNum(slot.firstTMult, 0)),
                        firstGMult: Math.max(SharedDB.safeNum(entry.leadSlot.firstGMult, 0), SharedDB.safeNum(slot.firstGMult, 0))
                    });
                }
            } else {
                entry.inSolo = true;
                entry.soloSlot = slot;
            }
        };

        leadSlots.forEach(function(s) { registerSlot(s, 'LEAD'); });
        soloSlots.forEach(function(s) { registerSlot(s, 'SOLO'); });

        var unifiedMasters = Object.values(uniqueMastersMap);

        unifiedMasters.forEach(function(entry) {
            var mCard = entry.card;
            var kMult = getKakuseiMult(mCard);
            var impact = 0;

            if (entry.inLead && entry.leadSlot) {
                var ls = entry.leadSlot;
                var firstLeadT = Math.max(SharedDB.safeNum(ls.firstAxeTMult, 0), SharedDB.safeNum(ls.firstHamTMult, 0), SharedDB.safeNum(ls.firstTMult, 0)) / kMult;
                var firstLeadG = SharedDB.safeNum(ls.firstGMult, 0) / kMult;
                impact += (15500000 * (firstLeadT / 100)) + (SharedDB.safeNum(mCard.baseAttack, 1000) * (firstLeadG / 100));
            }
            if (entry.inSolo && entry.soloSlot) {
                var ss = entry.soloSlot;
                var firstSoloG = SharedDB.safeNum(ss.firstGMult, 0) / kMult;
                var firstSoloGk = SharedDB.safeNum(ss.firstGekirei, 0);
                impact += (450000 * (firstSoloG / 100)) + (firstSoloGk * 150);
                if (ss.role === 'ACE') {
                    impact += 8000000;
                }
            }
            entry.copyImpactScore = impact;
        });

        var assignedMap = Object.create(null);
        var leadAddedStatsMap = Object.create(null);
        var soloAddedStatsMap = Object.create(null);
        var usedAdjutantUniqueIds = new Set();
        var usedGeneralCardNos = new Set();

        unifiedMasters.forEach(function(entry) {
            var uid = entry.card.uniqueId;
            assignedMap[uid] = [];
            leadAddedStatsMap[uid] = { tBuff: 0, axeTBuff: 0, hamTBuff: 0, gBuff: 0, spdPct: 0, gkAdd: 0, rrAdd: 0, atkBonus: 0, spdBonus: 0 };
            soloAddedStatsMap[uid] = { tBuff: 0, gBuff: 0, spdPct: 0, gkAdd: 0, rrAdd: 0, atkBonus: 0, spdBonus: 0 };
        });

        var applyAdjutantToEntry = function(entry, fkObj) {
            var uid = entry.card.uniqueId;
            var kMult = getKakuseiMult(entry.card);
            var rRate = SharedDB.safeNum(fkObj.copyRate, 0) / 100;
            var atkB = SharedDB.safeNum(fkObj.atkBonus, 0);
            var spdB = SharedDB.safeNum(fkObj.spdBonus, 0);

            if (entry.inLead && entry.leadSlot) {
                var ls = entry.leadSlot;
                leadAddedStatsMap[uid].atkBonus += atkB;
                leadAddedStatsMap[uid].spdBonus += spdB;
                if (fkObj.isGeneralSkill && fkObj.genStats) {
                    leadAddedStatsMap[uid].tBuff += SharedDB.safeNum(fkObj.genStats.leadT, 0);
                    leadAddedStatsMap[uid].axeTBuff += SharedDB.safeNum(fkObj.genStats.leadAxeT, 0);
                    leadAddedStatsMap[uid].hamTBuff += SharedDB.safeNum(fkObj.genStats.leadHamT, 0);
                    leadAddedStatsMap[uid].gBuff += SharedDB.safeNum(fkObj.genStats.leadG, 0);
                    leadAddedStatsMap[uid].spdPct += SharedDB.safeNum(fkObj.genStats.leadSpd, 0);
                } else if (rRate > 0) {
                    var fAxe = (ls.firstAxeTMult !== undefined) ? SharedDB.safeNum(ls.firstAxeTMult, 0) : SharedDB.safeNum(ls.firstTMult, 0);
                    var fHam = (ls.firstHamTMult !== undefined) ? SharedDB.safeNum(ls.firstHamTMult, 0) : SharedDB.safeNum(ls.firstTMult, 0);
                    leadAddedStatsMap[uid].tBuff += (SharedDB.safeNum(ls.firstTMult, 0) / kMult) * rRate;
                    leadAddedStatsMap[uid].axeTBuff += (fAxe / kMult) * rRate;
                    leadAddedStatsMap[uid].hamTBuff += (fHam / kMult) * rRate;
                    leadAddedStatsMap[uid].gBuff += (SharedDB.safeNum(ls.firstGMult, 0) / kMult) * rRate;
                    leadAddedStatsMap[uid].spdPct += (SharedDB.safeNum(ls.firstTroopSpeedPct, 0) / kMult) * rRate;
                    leadAddedStatsMap[uid].gkAdd += Math.floor(SharedDB.safeNum(ls.firstGekirei, 0) * rRate);
                    leadAddedStatsMap[uid].rrAdd += Math.round((SharedDB.safeNum(ls.firstRairei, 0) / kMult) * rRate * 100) / 100;
                }
            }
            if (entry.inSolo && entry.soloSlot) {
                var ss = entry.soloSlot;
                soloAddedStatsMap[uid].atkBonus += atkB;
                soloAddedStatsMap[uid].spdBonus += spdB;
                if (fkObj.isGeneralSkill && fkObj.genStats) {
                    soloAddedStatsMap[uid].gBuff += SharedDB.safeNum(fkObj.genStats.soloG, 0);
                    soloAddedStatsMap[uid].spdPct += SharedDB.safeNum(fkObj.genStats.soloSpd, 0);
                    soloAddedStatsMap[uid].gkAdd += Math.floor(SharedDB.safeNum(fkObj.genStats.soloGk, 0));
                    soloAddedStatsMap[uid].rrAdd += Math.round(SharedDB.safeNum(fkObj.genStats.soloRr, 0) * 100) / 100;
                } else if (rRate > 0) {
                    soloAddedStatsMap[uid].tBuff += (SharedDB.safeNum(ss.firstTMult, 0) / kMult) * rRate;
                    soloAddedStatsMap[uid].gBuff += (SharedDB.safeNum(ss.firstGMult, 0) / kMult) * rRate;
                    soloAddedStatsMap[uid].spdPct += (SharedDB.safeNum(ss.firstSpeedPct, 0) / kMult) * rRate;
                    soloAddedStatsMap[uid].gkAdd += Math.floor(SharedDB.safeNum(ss.firstGekirei, 0) * rRate);
                    soloAddedStatsMap[uid].rrAdd += Math.round((SharedDB.safeNum(ss.firstRairei, 0) / kMult) * rRate * 100) / 100;
                }
            }
        };

        var priorityMasters = unifiedMasters.filter(function(e) { return e.bestRank <= 3; });
        var speedOnlyMasters = unifiedMasters.filter(function(e) { return e.bestRank === 4; });

        if (!isReassignMode) {
            unifiedMasters.forEach(function(entry) {
                var mCard = entry.card;
                if (SharedDB.isHaBusho(mCard) || !Array.isArray(mCard.fukusho)) return;
                var list = [];
                mCard.fukusho.forEach(function(rawFk) {
                    var inf = SharedDB.getMirrorSkillInfo(rawFk);
                    var isTeisenFk = isTeisenAdjutantObject(rawFk);
                    var st = SharedDB.getAdjutantStatusEffect(rawFk, inf);
                    if (inf || isTeisenFk) {
                        var rate = isTeisenFk ? 100 : SharedDB.calcAdjutantEffectiveCopyRate(mCard, rawFk, inf);
                        var lbl = isTeisenFk ? ((st.isBu ? '[武]' : '') + '帝仙鏡 100% [主将C1化]') : formatMirrorLabelWithCost(inf, rate);
                        var wrapped = Object.assign({}, rawFk, {
                            copyRate: rate,
                            label: lbl,
                            atkBonus: st.atkBonus,
                            spdBonus: st.spdBonus,
                            info: inf || { type: 'senkyo', rate: 100 }
                        });
                        list.push(wrapped);
                        applyAdjutantToEntry(entry, wrapped);
                    } else {
                        var gCandCur = buildGeneralAdjutantCandidateForMaster(rawFk, entry, primaryTroop, weatherObj);
                        if (gCandCur) {
                            var wrappedGen = Object.assign({}, rawFk, {
                                copyRate: 0,
                                label: gCandCur.label,
                                atkBonus: st.atkBonus,
                                spdBonus: st.spdBonus,
                                isGeneralSkill: true,
                                genStats: gCandCur.genStats
                            });
                            list.push(wrappedGen);
                            applyAdjutantToEntry(entry, wrappedGen);
                        } else {
                            var wrappedPlain = Object.assign({}, rawFk, {
                                copyRate: 0,
                                label: rawFk.label || ((st.isBu ? '[武]' : st.isEi ? '[鋭]' : '') + '一般副将(効果なし)'),
                                atkBonus: st.atkBonus,
                                spdBonus: st.spdBonus
                            });
                            list.push(wrappedPlain);
                            applyAdjutantToEntry(entry, wrappedPlain);
                        }
                    }
                });
                assignedMap[mCard.uniqueId] = list;
            });
            return {
                assignedMap: assignedMap,
                leadAddedStatsMap: leadAddedStatsMap,
                soloAddedStatsMap: soloAddedStatsMap,
                frontBackUsedCount: 0,
                speedLeftoverUsedCount: 0
            };
        }

        priorityMasters.sort(function(a, b) {
            if (Math.abs(b.copyImpactScore - a.copyImpactScore) > 1) {
                return b.copyImpactScore - a.copyImpactScore;
            }
            return a.bestRank - b.bestRank;
        });

        var allMasterUniqueIds = new Set(Object.keys(uniqueMastersMap));
        var allMasterCardNos = new Set();
        unifiedMasters.forEach(function(e) {
            if (e.card && e.card.cardNo) allMasterCardNos.add(String(e.card.cardNo));
        });

        var availableMirrors = allMirrorPool.filter(function(m) {
            return !allMasterUniqueIds.has(m.uniqueId) &&
                   (!m.cardNo || !allMasterCardNos.has(String(m.cardNo)));
        });
        var availableGenerals = allGeneralPool.filter(function(c) {
            return !allMasterUniqueIds.has(c.uniqueId) &&
                   (!c.cardNo || !allMasterCardNos.has(String(c.cardNo)));
        });

        var curCostMap = Object.create(null);
        unifiedMasters.forEach(function(e) { curCostMap[e.card.uniqueId] = 0; });

        priorityMasters.forEach(function(entry) {
            var uid = entry.card.uniqueId;
            var tMirror = preTeisenMap && preTeisenMap[uid];
            if (!tMirror || usedAdjutantUniqueIds.has(tMirror.uniqueId)) return;

            var mCard = entry.card;
            var mRarity = String(mCard.rarity || 'SL').toUpperCase();
            var maxSlots = mRarity === 'SL' ? 2 : 1;
            var maxFk = SharedDB.safeNum(mCard.maxFukushoCost, 0);
            var remSlots = maxSlots - assignedMap[uid].length;
            var remMaxFk = maxFk - curCostMap[uid];
            if (remSlots <= 0) return;

            var elig = checkHokuAdjutantSafe(mCard, tMirror.card, tMirror.info, curCostMap[uid], remSlots, remMaxFk);
            if (!elig.ok) return;

            var fkObj = {
                name: tMirror.card.name,
                cardNo: tMirror.cardNo,
                imageSrc: tMirror.card.imageSrc || (tMirror.cardNo ? 'https://3gokushi.jp/img/card/card_' + tMirror.cardNo + '.jpg' : ''),
                rarity: 'SL',
                cost: SharedDB.safeNum(tMirror.card.cost, 1.0),
                baseAttack: SharedDB.safeNum(tMirror.card.baseAttack, 0),
                atkBonus: SharedDB.safeNum(elig.atkBonus, 0),
                spdBonus: SharedDB.safeNum(elig.spdBonus, 0),
                label: elig.label,
                copyRate: 100,
                uniqueId: tMirror.uniqueId,
                info: tMirror.info
            };

            usedAdjutantUniqueIds.add(fkObj.uniqueId);
            curCostMap[uid] += fkObj.cost;
            assignedMap[uid].push(fkObj);
            applyAdjutantToEntry(entry, fkObj);
        });

        priorityMasters.forEach(function(entry) {
            var mCard = entry.card;
            var maxFk = SharedDB.safeNum(mCard.maxFukushoCost, 0);
            if (SharedDB.isHaBusho(mCard) || maxFk <= 0) return;

            var mRarity = String(mCard.rarity || 'SL').toUpperCase();
            var maxSlots = mRarity === 'SL' ? 2 : 1;
            var uid = mCard.uniqueId;
            var currentAssigned = assignedMap[uid];
            if (currentAssigned.length >= maxSlots) return;

            var kMult = getKakuseiMult(mCard);
            var ls = entry.inLead ? entry.leadSlot : null;
            var ss = entry.inSolo ? entry.soloSlot : null;

            var firstLeadT = ls ? (Math.max(SharedDB.safeNum(ls.firstAxeTMult, 0), SharedDB.safeNum(ls.firstHamTMult, 0), SharedDB.safeNum(ls.firstTMult, 0)) / kMult) : 0;
            var firstLeadG = ls ? (SharedDB.safeNum(ls.firstGMult, 0) / kMult) : 0;
            var firstSoloG = ss ? (SharedDB.safeNum(ss.firstGMult, 0) / kMult) : 0;
            var firstSoloGk = ss ? SharedDB.safeNum(ss.firstGekirei, 0) : 0;

            var wGenEff = 0;
            if (entry.inSolo) wGenEff += 4500;
            if (entry.inLead) wGenEff += SharedDB.safeNum(mCard.baseAttack, 1000) / 100;

            var unusedMirrors = availableMirrors.filter(function(fk) {
                return !usedAdjutantUniqueIds.has(fk.uniqueId);
            });

            var validGeneralCands = [];
            for (var gi = 0; gi < availableGenerals.length; gi++) {
                var gCard = availableGenerals[gi];
                if (usedAdjutantUniqueIds.has(gCard.uniqueId)) continue;
                if (gCard.cardNo && usedGeneralCardNos.has(String(gCard.cardNo))) continue;
                var gCand = buildGeneralAdjutantCandidateForMaster(gCard, entry, primaryTroop, weatherObj);
                if (gCand) validGeneralCands.push(gCand);
            }

            var bestCombo = SharedDB.findBestAdjutantCombo(mCard, unusedMirrors, currentAssigned, curCostMap[uid], {
                allowSameName: true,
                disallowSenkyo: (entry.bestRank === 1),
                baseCopyT: firstLeadT,
                baseCopyG: firstLeadG + firstSoloG,
                baseCopyRaw: firstSoloGk,
                wTroop: 155000,
                wGen: wGenEff,
                wRaw: 150,
                wAtk: (entry.bestRank === 1 && entry.inSolo) ? 150 : 2,
                wSpd: 50,
                generalPool: validGeneralCands
            });

            bestCombo.forEach(function(chosenFk) {
                usedAdjutantUniqueIds.add(chosenFk.uniqueId);
                if (chosenFk.isGeneralSkill && chosenFk.cardNo) {
                    usedGeneralCardNos.add(String(chosenFk.cardNo));
                }
                curCostMap[uid] += chosenFk.cost;
                currentAssigned.push(chosenFk);
                applyAdjutantToEntry(entry, chosenFk);
            });
        });

        var frontBackUsedCount = usedAdjutantUniqueIds.size;

        speedOnlyMasters.forEach(function(entry) {
            var mCard = entry.card;
            var maxFk = SharedDB.safeNum(mCard.maxFukushoCost, 0);
            if (SharedDB.isHaBusho(mCard) || maxFk <= 0) return;

            var mRarity = String(mCard.rarity || 'SL').toUpperCase();
            var maxSlots = mRarity === 'SL' ? 2 : 1;
            var uid = mCard.uniqueId;
            var currentAssigned = assignedMap[uid];
            if (currentAssigned.length >= maxSlots) return;

            var kMult = getKakuseiMult(mCard);
            var ls = entry.inLead ? entry.leadSlot : null;
            var ss = entry.inSolo ? entry.soloSlot : null;

            var firstLeadSpd = ls ? (SharedDB.safeNum(ls.firstTroopSpeedPct, 0) / kMult) : 0;
            var firstSoloSpd = ss ? (SharedDB.safeNum(ss.firstSpeedPct, 0) / kMult) : 0;
            var firstSoloRr = ss ? (SharedDB.safeNum(ss.firstRairei, 0) / kMult) : 0;
            var hasCopyableSpeed = (firstLeadSpd > 0 || firstSoloSpd > 0 || firstSoloRr > 0);

            var unusedMirrors2 = hasCopyableSpeed ? availableMirrors.filter(function(fk) {
                return !usedAdjutantUniqueIds.has(fk.uniqueId);
            }) : [];

            var validSpeedGeneralCands = [];
            for (var gi2 = 0; gi2 < availableGenerals.length; gi2++) {
                var gCard2 = availableGenerals[gi2];
                if (usedAdjutantUniqueIds.has(gCard2.uniqueId)) continue;
                if (gCard2.cardNo && usedGeneralCardNos.has(String(gCard2.cardNo))) continue;
                var gCand2 = buildGeneralAdjutantCandidateForMaster(gCard2, entry, primaryTroop, weatherObj);
                if (gCand2) validSpeedGeneralCands.push(gCand2);
            }

            if (unusedMirrors2.length === 0 && validSpeedGeneralCands.length === 0) return;

            var bestCombo2 = SharedDB.findBestAdjutantCombo(mCard, unusedMirrors2, currentAssigned, curCostMap[uid], {
                allowSameName: true,
                disallowSenkyo: true,
                baseCopyT: firstLeadSpd,
                baseCopyG: firstSoloSpd,
                baseCopyRaw: firstSoloRr,
                wTroop: 5000,
                wGen: 5000,
                wRaw: 20000,
                wAtk: 0,
                wSpd: 150,
                generalPool: validSpeedGeneralCands
            });

            bestCombo2.forEach(function(chosenFk2) {
                var addsSpeed = false;
                if (chosenFk2.isGeneralSkill && chosenFk2.genStats) {
                    addsSpeed = (SharedDB.safeNum(chosenFk2.genStats.leadSpd, 0) > 0 ||
                                 SharedDB.safeNum(chosenFk2.genStats.soloSpd, 0) > 0 ||
                                 SharedDB.safeNum(chosenFk2.genStats.soloRr, 0) > 0);
                } else if (hasCopyableSpeed && SharedDB.safeNum(chosenFk2.copyRate, 0) > 0) {
                    addsSpeed = true;
                }
                if (!addsSpeed) return;

                usedAdjutantUniqueIds.add(chosenFk2.uniqueId);
                if (chosenFk2.isGeneralSkill && chosenFk2.cardNo) {
                    usedGeneralCardNos.add(String(chosenFk2.cardNo));
                }
                curCostMap[uid] += chosenFk2.cost;
                currentAssigned.push(chosenFk2);
                applyAdjutantToEntry(entry, chosenFk2);
            });
        });

        var speedLeftoverUsedCount = usedAdjutantUniqueIds.size - frontBackUsedCount;

        return {
            assignedMap: assignedMap,
            leadAddedStatsMap: leadAddedStatsMap,
            soloAddedStatsMap: soloAddedStatsMap,
            frontBackUsedCount: frontBackUsedCount,
            speedLeftoverUsedCount: speedLeftoverUsedCount
        };
    }

    function fastUpdateHokuMultipliers() {
        if (!currentHokuSetup) { run(false); return; }
        var setup = currentHokuSetup;
        var buff10Mult = isBuff10 ? 1.1 : 1.0;

        var soloGo = isSoloGoEnabled ? SharedDB.safeNum(soloGoBuffValue, 0) : 0;
        var leadGo1 = isLeadGo1Enabled ? SharedDB.safeNum(leadGo1BuffValue, 0) : 0;
        var leadGo2 = isLeadGo2Enabled ? SharedDB.safeNum(leadGo2BuffValue, 0) : 0;
        var leadGoTotal = leadGo1 + leadGo2;

        setup.buff10Mult = buff10Mult;
        setup.soloGoBuff = soloGo;
        setup.leadGo1Buff = leadGo1;
        setup.leadGo2Buff = leadGo2;
        setup.leadGoTotalBuff = leadGoTotal;

        var axeTroop = HokubatsuDB.HOKUBATSU_TROOPS.AXE;
        var hammerTroop = HokubatsuDB.HOKUBATSU_TROOPS.HAMMER;
        var troopCount = setup.troopCount;

        (setup.leadAxeAceSummaries || []).forEach(function(s) {
            var ace = s.item;
            var adj = setup.unifiedAdj.leadAddedStatsMap[ace.card.uniqueId] || { axeTBuff: 0, gBuff: 0, atkBonus: 0 };
            var effGenAtk = SharedDB.safeNum(ace.card.baseAttack, 1000) + adj.atkBonus;
            var selfAndAdjMult = ace.evAxe.tMult + SharedDB.safeNum(adj.axeTBuff, 0);
            var totAxeMult = selfAndAdjMult + setup.leadSupportTroopBuffAxe + leadGoTotal;
            var genMult = ace.evAxe.gMult + adj.gBuff + leadGoTotal;
            s.selfAndAdjMult = selfAndAdjMult;
            s.totMult = totAxeMult;
            s.dmg = Math.floor((axeTroop.attack * troopCount * (1 + totAxeMult / 100) + effGenAtk * (1 + genMult / 100)) * buff10Mult);
        });

        (setup.leadHammerAceSummaries || []).forEach(function(s) {
            var ace = s.item;
            var adj = setup.unifiedAdj.leadAddedStatsMap[ace.card.uniqueId] || { hamTBuff: 0, gBuff: 0, atkBonus: 0 };
            var effGenAtk = SharedDB.safeNum(ace.card.baseAttack, 1000) + adj.atkBonus;
            var selfAndAdjMult = ace.evHam.tMult + SharedDB.safeNum(adj.hamTBuff, 0);
            var totHamMult = selfAndAdjMult + setup.leadSupportTroopBuffHam + leadGoTotal;
            var genMult = ace.evHam.gMult + adj.gBuff + leadGoTotal;
            s.selfAndAdjMult = selfAndAdjMult;
            s.totMult = totHamMult;
            s.dmg = Math.floor((hammerTroop.attack * troopCount * (1 + totHamMult / 100) + effGenAtk * (1 + genMult / 100)) * buff10Mult);
        });

        setup.soloAceSummaries.forEach(function(s) {
            var ace = s.item;
            var adj = setup.unifiedAdj.soloAddedStatsMap[ace.card.uniqueId] || { gBuff: 0, spdPct: 0, atkBonus: 0, spdBonus: 0 };
            var aceGk = (s.aceGekireiTotal !== undefined) ? s.aceGekireiTotal : setup.soloTotalGekirei;
            var effAtk = SharedDB.safeNum(ace.card.baseAttack, 1000) + adj.atkBonus + aceGk;
            var totGenBuff = ace.evSolo.gMult + adj.gBuff + setup.soloSupportGenBuff + soloGo;
            s.effAtk = effAtk;
            s.totGenBuff = totGenBuff;
            s.finalDmg = Math.floor(effAtk * (1 + totGenBuff / 100) * buff10Mult);
        });

        render(setup);
    }

    function run(shouldAuto) {
        try {
            var uCards = AppCards.userCards;
            if (!uCards || uCards.length === 0) return;
            var wMeta = WEATHER_META[currentWeather] || WEATHER_META.SUN;
            AppCards.setStatusLog("北伐統合デッキ最適化計算中... (" + uCards.length + "枚・天候[" + wMeta.label + "])");

            var elTroop = document.getElementById('hokuLeadTroop');
            var elAdjMode = document.getElementById('hokuAdjutantMode');
            var selectedTroopKey = (elTroop && elTroop.value === 'HAMMER') ? 'HAMMER' : 'AXE';
            var primaryTroop = HokubatsuDB.HOKUBATSU_TROOPS[selectedTroopKey] || HokubatsuDB.HOKUBATSU_TROOPS.AXE;
            var axeTroop = HokubatsuDB.HOKUBATSU_TROOPS.AXE;
            var hammerTroop = HokubatsuDB.HOKUBATSU_TROOPS.HAMMER;
            var troopCount = HOKUBATSU_TROOP_COUNT;
            var adjMode = elAdjMode ? elAdjMode.value : 'REASSIGN_ALL';
            var isReassign = (adjMode !== 'CURRENT');

            var validCards = uCards.filter(function(c) {
                if (AppCards.excludedCardIds.has(c.uniqueId)) return false;
                if (!isReassign && c.isAdjutant) return false;
                return true;
            });

            var unifiedPools = SharedDB.buildUnifiedAdjutantPools(uCards, AppCards.excludedCardIds, isReassign);
            var allMirrorPool = unifiedPools.mirrorPool;
            var allGeneralPool = unifiedPools.generalPool;

            var currentEffectiveCostMap = Object.create(null);
            var currentHasTeisenMap = Object.create(null);
            var preExistingLeadStatsMap = Object.create(null);
            var preExistingSoloStatsMap = Object.create(null);

            validCards.forEach(function(c) {
                var baseC = SharedDB.safeNum(c.originalCost !== undefined ? c.originalCost : c.cost, 4.5);
                if (!isReassign && cardHasEquippedTeisen(c) && baseC > 1.0 + 1e-6) {
                    currentEffectiveCostMap[c.uniqueId] = 1.0;
                    currentHasTeisenMap[c.uniqueId] = true;
                } else {
                    currentEffectiveCostMap[c.uniqueId] = baseC;
                    currentHasTeisenMap[c.uniqueId] = false;
                }

                preExistingLeadStatsMap[c.uniqueId] = { tBuff: 0, axeTBuff: 0, hamTBuff: 0, gBuff: 0, spdPct: 0, atkBonus: 0 };
                preExistingSoloStatsMap[c.uniqueId] = { gBuff: 0, spdPct: 0, gkAdd: 0, rrAdd: 0, atkBonus: 0 };

                if (!isReassign && !SharedDB.isHaBusho(c) && Array.isArray(c.fukusho) && c.fukusho.length > 0) {
                    var cSol = getCardSoldierKeyHoku(c);
                    var kMultC = getKakuseiMult(c);
                    var evAxeC = evaluateCardHoku(c, axeTroop, 'SL', 4.5, true, currentWeather, cSol);
                    var evHamC = evaluateCardHoku(c, hammerTroop, 'SL', 4.5, true, currentWeather, cSol);
                    var evLeadC = (selectedTroopKey === 'HAMMER') ? evHamC : evAxeC;
                    var evSoloC = evaluateCardHoku(c, null, 'SL', 4.5, true, currentWeather, cSol);
                    var dummyEntry = {
                        card: c,
                        bestRank: (evLeadC.isAttackLead || evSoloC.isAttackLead) ? 1 : 2,
                        inLead: true,
                        inLeadAxe: true,
                        inLeadHam: true,
                        inSolo: true,
                        leadSlot: { role: evLeadC.isAttackLead ? 'ACE' : 'FRONT' },
                        soloSlot: { role: evSoloC.isAttackLead ? 'ACE' : 'FRONT' }
                    };

                    c.fukusho.forEach(function(rawFk) {
                        var inf = SharedDB.getMirrorSkillInfo(rawFk);
                        var isTeisenFk = isTeisenAdjutantObject(rawFk);
                        var st = SharedDB.getAdjutantStatusEffect(rawFk, inf);
                        preExistingLeadStatsMap[c.uniqueId].atkBonus += SharedDB.safeNum(st.atkBonus, 0);
                        preExistingSoloStatsMap[c.uniqueId].atkBonus += SharedDB.safeNum(st.atkBonus, 0);

                        if (inf || isTeisenFk) {
                            var rate = (isTeisenFk ? 100 : SharedDB.calcAdjutantEffectiveCopyRate(c, rawFk, inf)) / 100;
                            preExistingLeadStatsMap[c.uniqueId].axeTBuff += (SharedDB.safeNum(evAxeC.isAttackLead ? evAxeC.firstTMult : evAxeC.firstSupportTMult, 0) / kMultC) * rate;
                            preExistingLeadStatsMap[c.uniqueId].hamTBuff += (SharedDB.safeNum(evHamC.isAttackLead ? evHamC.firstTMult : evHamC.firstSupportTMult, 0) / kMultC) * rate;
                            preExistingLeadStatsMap[c.uniqueId].tBuff += (SharedDB.safeNum(evLeadC.isAttackLead ? evLeadC.firstTMult : evLeadC.firstSupportTMult, 0) / kMultC) * rate;
                            preExistingLeadStatsMap[c.uniqueId].gBuff += (SharedDB.safeNum(evLeadC.isAttackLead ? evLeadC.firstGMult : evLeadC.firstSupportGMult, 0) / kMultC) * rate;
                            preExistingLeadStatsMap[c.uniqueId].spdPct += (SharedDB.safeNum(evLeadC.firstSupportTroopSpeedPct, 0) / kMultC) * rate;

                            preExistingSoloStatsMap[c.uniqueId].gBuff += (SharedDB.safeNum(evSoloC.isAttackLead ? evSoloC.firstGMult : evSoloC.firstSupportGMult, 0) / kMultC) * rate;
                            preExistingSoloStatsMap[c.uniqueId].spdPct += (SharedDB.safeNum(evSoloC.firstSupportSpeedPct, 0) / kMultC) * rate;
                            preExistingSoloStatsMap[c.uniqueId].gkAdd += Math.floor(SharedDB.safeNum(evSoloC.firstGekirei, 0) * rate);
                            preExistingSoloStatsMap[c.uniqueId].rrAdd += Math.round((SharedDB.safeNum(evSoloC.firstRairei, 0) / kMultC) * rate * 100) / 100;
                        } else {
                            var gCand = buildGeneralAdjutantCandidateForMaster(rawFk, dummyEntry, primaryTroop, currentWeather);
                            if (gCand && gCand.genStats) {
                                preExistingLeadStatsMap[c.uniqueId].tBuff += SharedDB.safeNum(gCand.genStats.leadT, 0);
                                preExistingLeadStatsMap[c.uniqueId].axeTBuff += SharedDB.safeNum(gCand.genStats.leadAxeT, 0);
                                preExistingLeadStatsMap[c.uniqueId].hamTBuff += SharedDB.safeNum(gCand.genStats.leadHamT, 0);
                                preExistingLeadStatsMap[c.uniqueId].gBuff += SharedDB.safeNum(gCand.genStats.leadG, 0);
                                preExistingLeadStatsMap[c.uniqueId].spdPct += SharedDB.safeNum(gCand.genStats.leadSpd, 0);

                                preExistingSoloStatsMap[c.uniqueId].gBuff += SharedDB.safeNum(gCand.genStats.soloG, 0);
                                preExistingSoloStatsMap[c.uniqueId].spdPct += SharedDB.safeNum(gCand.genStats.soloSpd, 0);
                                preExistingSoloStatsMap[c.uniqueId].gkAdd += Math.floor(SharedDB.safeNum(gCand.genStats.soloGk, 0));
                                preExistingSoloStatsMap[c.uniqueId].rrAdd += Math.round(SharedDB.safeNum(gCand.genStats.soloRr, 0) * 100) / 100;
                            }
                        }
                    });
                }
            });

            var mirrorCount = allMirrorPool.length;
            var initSlCopyRatio = isReassign ? (mirrorCount >= 18 ? 1.55 : (mirrorCount >= 10 ? 1.15 : 0.65)) : 0;
            var initLCopyRatio = isReassign ? (mirrorCount >= 18 ? 0.65 : (mirrorCount >= 10 ? 0.45 : 0.25)) : 0;

            var teisenMirrors = isReassign ? allMirrorPool.filter(isTeisenMirrorItem) : [];

            var dedupHokuPool = function(pool, usedIds, usedNos) {
                var bestMap = Object.create(null);
                for (var idx = 0; idx < pool.length; idx++) {
                    var it = pool[idx];
                    var cNo = it.card.cardNo || it.card.uniqueId;
                    if (usedIds.has(it.card.uniqueId) || usedNos.has(cNo)) continue;
                    if (!bestMap[cNo] || it.scoreValue > bestMap[cNo].scoreValue) bestMap[cNo] = it;
                }
                return Object.values(bestMap);
            };

            function buildHokubatsuPlan(leadAdjOverrideMap, soloAdjOverrideMap) {
                var usedTeisenIds = new Set();
                var preTeisenMap = Object.create(null);

                var leadAxeAceCandidates = [];
                var leadHammerAceCandidates = [];
                var leadGlobalSupportPool = [];
                var leadBoundSupportPool = [];
                var leadSpeedPool = [];

                for (var i = 0; i < validCards.length; i++) {
                    var c = validCards[i];
                    var cSol = getCardSoldierKeyHoku(c);
                    var cost = currentEffectiveCostMap[c.uniqueId];
                    var hasCurTeisen = Boolean(currentHasTeisenMap[c.uniqueId]);
                    var cRarity = String(c.rarity || 'SL').toUpperCase();
                    var hasAdjSlot = (!SharedDB.isHaBusho(c) && SharedDB.safeNum(c.maxFukushoCost, 0) > 0 && isReassign);
                    var estRatio = !hasAdjSlot ? 0 : (cRarity === 'SL' ? initSlCopyRatio : initLCopyRatio);
                    var kSelf = getKakuseiMult(c);

                    var evAxe = evaluateCardHoku(c, axeTroop, 'SL', 4.5, true, currentWeather, cSol);
                    var evHam = evaluateCardHoku(c, hammerTroop, 'SL', 4.5, true, currentWeather, cSol);
                    var evSel = (selectedTroopKey === 'HAMMER') ? evHam : evAxe;

                    var curLeadAdj = !isReassign ? preExistingLeadStatsMap[c.uniqueId] : null;
                    var ovLeadAdj = (leadAdjOverrideMap && leadAdjOverrideMap[c.uniqueId]) ? leadAdjOverrideMap[c.uniqueId] : null;

                    // 戦斧兵（斧兵）専用エース候補：実際に斧兵への兵士攻撃バフ(evAxe.tMult > 0)を持つ武将のみ
                    if (evAxe.isAttackLead && !evAxe.isManualSupport && !evAxe.isPassiveSupport && evAxe.tMult > 0) {
                        var exAxeT = ovLeadAdj ? SharedDB.safeNum(ovLeadAdj.axeTBuff, 0)
                                   : (!isReassign && curLeadAdj ? curLeadAdj.axeTBuff : (hasAdjSlot ? (evAxe.firstTMult / kSelf) * estRatio : 0));
                        var exAxeG = ovLeadAdj ? SharedDB.safeNum(ovLeadAdj.gBuff, 0)
                                   : (!isReassign && curLeadAdj ? curLeadAdj.gBuff : (hasAdjSlot ? (evAxe.firstGMult / kSelf) * estRatio : 0));
                        var exAxeAtk = ovLeadAdj ? SharedDB.safeNum(ovLeadAdj.atkBonus, 0)
                                     : (curLeadAdj ? curLeadAdj.atkBonus : 0);
                        var scoreAxeOnly = axeTroop.attack * troopCount * (1 + (evAxe.tMult + exAxeT) / 100) +
                                           (SharedDB.safeNum(c.baseAttack, 1000) + exAxeAtk) * (1 + (evAxe.gMult + exAxeG) / 100);

                        leadAxeAceCandidates.push({
                            card: c,
                            role: 'ACE',
                            aceTroopKey: 'AXE',
                            effectiveCost: cost,
                            hasTeisenkyo: hasCurTeisen,
                            evAxe: evAxe,
                            evHam: evHam,
                            evSel: evAxe,
                            firstTMult: evAxe.firstTMult,
                            firstAxeTMult: evAxe.firstTMult,
                            firstHamTMult: evHam.firstTMult,
                            firstGMult: evAxe.firstGMult,
                            firstSpeedPct: evAxe.firstSpeedPct,
                            firstTroopSpeedPct: evAxe.firstTroopSpeedPct,
                            firstGekirei: 0,
                            firstRairei: 0,
                            scoreValue: scoreAxeOnly
                        });
                    }

                    // 大錘兵（錘兵）専用エース候補：実際に錘兵への兵士攻撃バフ(evHam.tMult > 0)を持つ武将のみ
                    if (evHam.isAttackLead && !evHam.isManualSupport && !evHam.isPassiveSupport && evHam.tMult > 0) {
                        var exHamT = ovLeadAdj ? SharedDB.safeNum(ovLeadAdj.hamTBuff, 0)
                                   : (!isReassign && curLeadAdj ? curLeadAdj.hamTBuff : (hasAdjSlot ? (evHam.firstTMult / kSelf) * estRatio : 0));
                        var exHamG = ovLeadAdj ? SharedDB.safeNum(ovLeadAdj.gBuff, 0)
                                   : (!isReassign && curLeadAdj ? curLeadAdj.gBuff : (hasAdjSlot ? (evHam.firstGMult / kSelf) * estRatio : 0));
                        var exHamAtk = ovLeadAdj ? SharedDB.safeNum(ovLeadAdj.atkBonus, 0)
                                     : (curLeadAdj ? curLeadAdj.atkBonus : 0);
                        var scoreHamOnly = hammerTroop.attack * troopCount * (1 + (evHam.tMult + exHamT) / 100) +
                                           (SharedDB.safeNum(c.baseAttack, 1000) + exHamAtk) * (1 + (evHam.gMult + exHamG) / 100);

                        leadHammerAceCandidates.push({
                            card: c,
                            role: 'ACE',
                            aceTroopKey: 'HAMMER',
                            effectiveCost: cost,
                            hasTeisenkyo: hasCurTeisen,
                            evAxe: evAxe,
                            evHam: evHam,
                            evSel: evHam,
                            firstTMult: evHam.firstTMult,
                            firstAxeTMult: evAxe.firstTMult,
                            firstHamTMult: evHam.firstTMult,
                            firstGMult: evHam.firstGMult,
                            firstSpeedPct: evHam.firstSpeedPct,
                            firstTroopSpeedPct: evHam.firstTroopSpeedPct,
                            firstGekirei: 0,
                            firstRairei: 0,
                            scoreValue: scoreHamOnly
                        });
                    }

                    // 引率 前衛・後衛サポート：掩護オーラ攻撃バフ(supportTMult)を持つ武将のみ
                    if (!evSel.isAttackLead && (evAxe.supportTMult > 0 || evHam.supportTMult > 0)) {
                        var baseSupScore = (selectedTroopKey === 'HAMMER')
                            ? (evHam.supportTMult * 0.65 + evAxe.supportTMult * 0.35)
                            : (evAxe.supportTMult * 0.65 + evHam.supportTMult * 0.35);
                        var bestSupFirstT = Math.max(evAxe.firstSupportTMult, evHam.firstSupportTMult);
                        var bestSupFirstG = Math.max(evAxe.firstSupportGMult, evHam.firstSupportGMult);

                        var adjBonusL = 0;
                        if (ovLeadAdj) {
                            adjBonusL = SharedDB.safeNum(ovLeadAdj.tBuff, 0);
                        } else if (!isReassign && curLeadAdj) {
                            adjBonusL = curLeadAdj.tBuff;
                        } else if (hasAdjSlot) {
                            adjBonusL = (bestSupFirstT / kSelf) * estRatio;
                        }

                        var supItem = {
                            card: c,
                            effectiveCost: cost,
                            cost: cost,
                            hasTeisenkyo: hasCurTeisen,
                            evAxe: evAxe,
                            evHam: evHam,
                            evSel: evSel,
                            firstTMult: bestSupFirstT,
                            firstAxeTMult: evAxe.firstSupportTMult,
                            firstHamTMult: evHam.firstSupportTMult,
                            firstGMult: bestSupFirstG,
                            firstSpeedPct: evSel.firstSupportSpeedPct,
                            firstTroopSpeedPct: evSel.firstSupportTroopSpeedPct,
                            firstGekirei: 0,
                            firstRairei: 0,
                            isBound: evSel.mustBeSameBase,
                            isManual: evSel.isManualSupport,
                            scoreValue: baseSupScore + adjBonusL
                        };

                        if (evSel.mustBeSameBase) {
                            leadBoundSupportPool.push(Object.assign({}, supItem, { role: 'FRONT' }));
                        } else {
                            leadGlobalSupportPool.push(Object.assign({}, supItem, { role: 'BACK' }));
                        }
                    }

                    // 引率 速度掩護陣：他部隊へ速度を付与するパッシブ(supportTroopSpeedPct)を持つ武将のみ
                    if (!evSel.isAttackLead && evSel.supportTroopSpeedPct > 0) {
                        var adjSpdL = ovLeadAdj
                            ? SharedDB.safeNum(ovLeadAdj.spdPct, 0)
                            : (!isReassign && curLeadAdj ? curLeadAdj.spdPct : (hasAdjSlot ? (evSel.firstSupportTroopSpeedPct / kSelf) * estRatio : 0));

                        leadSpeedPool.push({
                            card: c,
                            role: 'SPEED',
                            effectiveCost: cost,
                            cost: cost,
                            hasTeisenkyo: hasCurTeisen,
                            evSel: evSel,
                            firstTMult: 0,
                            firstAxeTMult: 0,
                            firstHamTMult: 0,
                            firstGMult: 0,
                            firstSpeedPct: evSel.firstSupportSpeedPct,
                            firstTroopSpeedPct: evSel.firstSupportTroopSpeedPct,
                            firstGekirei: 0,
                            firstRairei: 0,
                            isBound: evSel.mustBeSameBase,
                            scoreValue: evSel.supportTroopSpeedPct + adjSpdL
                        });
                    }
                }

                if (isReassign && teisenMirrors.length > 0) {
                    var unusedTeisenL = teisenMirrors.filter(function(m) { return !usedTeisenIds.has(m.uniqueId); });
                    preAssignTeisenkyoToSupport([leadGlobalSupportPool, leadBoundSupportPool], unusedTeisenL, preTeisenMap, usedTeisenIds);
                }

                var leadUsedUniqueIds = new Set();
                var leadUsedCardNos = new Set();

                var availLeadBack = dedupHokuPool(leadGlobalSupportPool, leadUsedUniqueIds, leadUsedCardNos);
                var pickedLeadBack = HokubatsuDB.solveHokubatsu2DDP(10, 25.0, availLeadBack).picked;
                pickedLeadBack.forEach(function(x) {
                    x.role = 'BACK';
                    leadUsedUniqueIds.add(x.card.uniqueId);
                    leadUsedCardNos.add(x.card.cardNo || x.card.uniqueId);
                });

                var boundCandsL = dedupHokuPool(leadBoundSupportPool, leadUsedUniqueIds, leadUsedCardNos).map(function(x) {
                    return Object.assign({}, x, { role: 'FRONT', scoreValue: x.scoreValue * 1.03 });
                });
                var overflowGlobalCandsL = dedupHokuPool(leadGlobalSupportPool, leadUsedUniqueIds, leadUsedCardNos).map(function(x) {
                    return Object.assign({}, x, { role: 'FRONT' });
                });
                var availLeadFront = boundCandsL.concat(overflowGlobalCandsL);
                var pickedLeadFront = HokubatsuDB.solveHokubatsu2DDP(10, 25.0, availLeadFront).picked;
                pickedLeadFront.forEach(function(x) {
                    x.role = 'FRONT';
                    leadUsedUniqueIds.add(x.card.uniqueId);
                    leadUsedCardNos.add(x.card.cardNo || x.card.uniqueId);
                });

                var availLeadSpeed = dedupHokuPool(leadSpeedPool, leadUsedUniqueIds, leadUsedCardNos);
                var pickedLeadSpeed = HokubatsuDB.solveHokubatsu2DDP(10, 25.0, availLeadSpeed).picked;
                pickedLeadSpeed.forEach(function(x) {
                    x.role = 'SPEED';
                    leadUsedUniqueIds.add(x.card.uniqueId);
                    leadUsedCardNos.add(x.card.cardNo || x.card.uniqueId);
                });

                var soloAceCandidates = [];
                var soloAceFallbackCandidates = [];
                var soloGlobalSupportPool = [];
                var soloBoundSupportPool = [];
                var soloSpeedPool = [];

                var soloGoInit = isSoloGoEnabled ? SharedDB.safeNum(soloGoBuffValue, 0) : 0;
                var estGekireiBase = 250000;
                var estSupportMultBase = 25000 + soloGoInit;

                for (var j = 0; j < validCards.length; j++) {
                    var sc = validCards[j];
                    var scSol = getCardSoldierKeyHoku(sc);
                    var sCost = currentEffectiveCostMap[sc.uniqueId];
                    var hasCurTeisenS = Boolean(currentHasTeisenMap[sc.uniqueId]);
                    var sRarity = String(sc.rarity || 'SL').toUpperCase();
                    var hasAdjSlotS = (!SharedDB.isHaBusho(sc) && SharedDB.safeNum(sc.maxFukushoCost, 0) > 0 && isReassign);
                    var estRatioS = !hasAdjSlotS ? 0 : (sRarity === 'SL' ? initSlCopyRatio : initLCopyRatio);
                    var kSelfS = getKakuseiMult(sc);

                    var evSoloAce = evaluateCardHoku(sc, null, 'SL', 4.5, true, currentWeather, scSol);
                    var evSolo = evaluateCardHoku(sc, null, 'SL', 4.5, true, currentWeather, null);
                    var curSoloAdj = !isReassign ? preExistingSoloStatsMap[sc.uniqueId] : null;

                    if (evSoloAce.isAttackLead && !evSoloAce.isManualSupport && !evSoloAce.isPassiveSupport) {
                        var baseAtk = SharedDB.safeNum(sc.baseAttack, 1000) + (curSoloAdj ? curSoloAdj.atkBonus : 0);
                        var exSG = curSoloAdj ? curSoloAdj.gBuff : 0;
                        var estSoloDmg = (baseAtk + estGekireiBase) * (1 + (estSupportMultBase + evSoloAce.gMult + exSG) / 100);
                        var aceObj = {
                            card: sc,
                            role: 'ACE',
                            effectiveCost: sCost,
                            hasTeisenkyo: hasCurTeisenS,
                            evSolo: evSoloAce,
                            firstTMult: 0,
                            firstGMult: evSoloAce.firstGMult,
                            firstSpeedPct: evSoloAce.firstSpeedPct,
                            firstTroopSpeedPct: 0,
                            firstGekirei: 0,
                            firstRairei: 0,
                            scoreValue: estSoloDmg
                        };
                        if (evSoloAce.gMult > 0 || evSoloAce.rawGekirei > 0) {
                            soloAceCandidates.push(aceObj);
                        } else {
                            soloAceFallbackCandidates.push(aceObj);
                        }
                    }

                    if (!evSolo.isAttackLead && (evSolo.supportGMult > 0 || evSolo.rawGekirei > 0)) {
                        var adjGS = 0, adjGkS = 0;
                        if (soloAdjOverrideMap && soloAdjOverrideMap[sc.uniqueId] !== undefined) {
                            adjGS = SharedDB.safeNum(soloAdjOverrideMap[sc.uniqueId].gBuff, 0);
                            adjGkS = SharedDB.safeNum(soloAdjOverrideMap[sc.uniqueId].gkAdd, 0);
                        } else if (!isReassign && curSoloAdj) {
                            adjGS = curSoloAdj.gBuff;
                            adjGkS = curSoloAdj.gkAdd;
                        } else if (hasAdjSlotS) {
                            if (evSolo.isGekirei) adjGkS = evSolo.firstGekirei * estRatioS;
                            else adjGS = (evSolo.firstSupportGMult / kSelfS) * estRatioS;
                        }

                        var unifiedSoloSupScore = ((evSolo.rawGekirei + adjGkS) * (1 + estSupportMultBase / 100)) + (350000 * ((evSolo.supportGMult + adjGS) / 100));
                        var soloSupItem = {
                            card: sc,
                            effectiveCost: sCost,
                            cost: sCost,
                            hasTeisenkyo: hasCurTeisenS,
                            evSolo: evSolo,
                            firstTMult: 0,
                            firstGMult: evSolo.firstSupportGMult,
                            firstSpeedPct: evSolo.firstSupportSpeedPct,
                            firstTroopSpeedPct: 0,
                            firstGekirei: evSolo.firstGekirei,
                            firstRairei: 0,
                            isBound: evSolo.mustBeSameBase,
                            isManual: evSolo.isManualSupport,
                            scoreValue: unifiedSoloSupScore
                        };

                        if (evSolo.mustBeSameBase) {
                            soloBoundSupportPool.push(Object.assign({}, soloSupItem, { role: 'FRONT' }));
                        } else {
                            soloGlobalSupportPool.push(Object.assign({}, soloSupItem, { role: 'BACK' }));
                        }
                    }

                    if (!evSolo.isAttackLead && (evSolo.rawRairei > 0 || evSolo.supportSpeedPct > 0)) {
                        var adjRrS = 0, adjSpdS = 0;
                        if (soloAdjOverrideMap && soloAdjOverrideMap[sc.uniqueId] !== undefined) {
                            adjRrS = SharedDB.safeNum(soloAdjOverrideMap[sc.uniqueId].rrAdd, 0);
                            adjSpdS = SharedDB.safeNum(soloAdjOverrideMap[sc.uniqueId].spdPct, 0);
                        } else if (!isReassign && curSoloAdj) {
                            adjRrS = curSoloAdj.rrAdd;
                            adjSpdS = curSoloAdj.spdPct;
                        } else if (hasAdjSlotS) {
                            if (evSolo.isRairei) adjRrS = (evSolo.firstRairei / kSelfS) * estRatioS;
                            else adjSpdS = (evSolo.firstSupportSpeedPct / kSelfS) * estRatioS;
                        }
                        var speedContribScore = ((evSolo.rawRairei + adjRrS) * 15) + (35 * ((evSolo.supportSpeedPct + adjSpdS) / 100));
                        soloSpeedPool.push({
                            card: sc,
                            role: 'SPEED',
                            effectiveCost: sCost,
                            cost: sCost,
                            hasTeisenkyo: hasCurTeisenS,
                            evSolo: evSolo,
                            firstTMult: 0,
                            firstGMult: 0,
                            firstSpeedPct: evSolo.firstSupportSpeedPct,
                            firstTroopSpeedPct: 0,
                            firstGekirei: 0,
                            firstRairei: evSolo.firstRairei,
                            isBound: evSolo.mustBeSameBase,
                            scoreValue: speedContribScore
                        });
                    }
                }

                if (isReassign && teisenMirrors.length > 0) {
                    var preTeisenSolo = Object.create(null);
                    var usedTeisenSolo = new Set();
                    preAssignTeisenkyoToSupport([soloGlobalSupportPool, soloBoundSupportPool], teisenMirrors, preTeisenSolo, usedTeisenSolo);
                    Object.keys(preTeisenSolo).forEach(function(uid) {
                        if (!preTeisenMap[uid]) {
                            preTeisenMap[uid] = preTeisenSolo[uid];
                        }
                    });
                }

                var soloSupportUsedIds = new Set();
                var soloSupportUsedNos = new Set();

                var availSoloBack = dedupHokuPool(soloGlobalSupportPool, soloSupportUsedIds, soloSupportUsedNos);
                var pickedSoloBack = HokubatsuDB.solveHokubatsu2DDP(10, 25.0, availSoloBack).picked;
                pickedSoloBack.forEach(function(x) {
                    x.role = 'BACK';
                    soloSupportUsedIds.add(x.card.uniqueId);
                    soloSupportUsedNos.add(x.card.cardNo || x.card.uniqueId);
                });

                var boundCandsS = dedupHokuPool(soloBoundSupportPool, soloSupportUsedIds, soloSupportUsedNos).map(function(x) {
                    return Object.assign({}, x, { role: 'FRONT', scoreValue: x.scoreValue * 1.03 });
                });
                var overflowGlobalCandsS = dedupHokuPool(soloGlobalSupportPool, soloSupportUsedIds, soloSupportUsedNos).map(function(x) {
                    return Object.assign({}, x, { role: 'FRONT' });
                });
                var availSoloFront = boundCandsS.concat(overflowGlobalCandsS);
                var pickedSoloFront = HokubatsuDB.solveHokubatsu2DDP(10, 25.0, availSoloFront).picked;
                pickedSoloFront.forEach(function(x) {
                    x.role = 'FRONT';
                    soloSupportUsedIds.add(x.card.uniqueId);
                    soloSupportUsedNos.add(x.card.cardNo || x.card.uniqueId);
                });

                var availSoloSpeed = dedupHokuPool(soloSpeedPool, soloSupportUsedIds, soloSupportUsedNos);
                var pickedSoloSpeed = HokubatsuDB.solveHokubatsu2DDP(10, 25.0, availSoloSpeed).picked;
                pickedSoloSpeed.forEach(function(x) {
                    x.role = 'SPEED';
                    soloSupportUsedIds.add(x.card.uniqueId);
                    soloSupportUsedNos.add(x.card.cardNo || x.card.uniqueId);
                });

                var blockedForAceIds = new Set();
                var blockedForAceNos = new Set();
                pickedLeadFront.concat(pickedLeadBack, pickedLeadSpeed, pickedSoloFront, pickedSoloBack, pickedSoloSpeed).forEach(function(x) {
                    blockedForAceIds.add(x.card.uniqueId);
                    blockedForAceNos.add(x.card.cardNo || x.card.uniqueId);
                });

                // 戦斧兵（斧兵）専用エース 5人を選出
                leadAxeAceCandidates.sort(function(a, b) { return b.scoreValue - a.scoreValue; });
                var axeAceUsedIds = new Set(blockedForAceIds);
                var axeAceUsedNos = new Set(blockedForAceNos);
                var pickedLeadAxeAces = [];
                for (var aai = 0; aai < leadAxeAceCandidates.length && pickedLeadAxeAces.length < 5; aai++) {
                    var laA = leadAxeAceCandidates[aai].card;
                    var laANo = laA.cardNo || laA.uniqueId;
                    if (!axeAceUsedIds.has(laA.uniqueId) && !axeAceUsedNos.has(laANo)) {
                        axeAceUsedIds.add(laA.uniqueId);
                        axeAceUsedNos.add(laANo);
                        pickedLeadAxeAces.push(leadAxeAceCandidates[aai]);
                    }
                }

                // 大錘兵（錘兵）専用エース 5人を選出
                leadHammerAceCandidates.sort(function(a, b) { return b.scoreValue - a.scoreValue; });
                var hamAceUsedIds = new Set(blockedForAceIds);
                var hamAceUsedNos = new Set(blockedForAceNos);
                var pickedLeadHammerAces = [];
                for (var hai = 0; hai < leadHammerAceCandidates.length && pickedLeadHammerAces.length < 5; hai++) {
                    var laH = leadHammerAceCandidates[hai].card;
                    var laHNo = laH.cardNo || laH.uniqueId;
                    if (!hamAceUsedIds.has(laH.uniqueId) && !hamAceUsedNos.has(laHNo)) {
                        hamAceUsedIds.add(laH.uniqueId);
                        hamAceUsedNos.add(laHNo);
                        pickedLeadHammerAces.push(leadHammerAceCandidates[hai]);
                    }
                }

                soloAceCandidates.sort(function(a, b) { return b.scoreValue - a.scoreValue; });
                soloAceFallbackCandidates.sort(function(a, b) { return b.scoreValue - a.scoreValue; });
                var allSoloAcePool = soloAceCandidates.concat(soloAceFallbackCandidates);

                var soloAceUsedIds = new Set(blockedForAceIds);
                var soloAceUsedNos = new Set(blockedForAceNos);
                var pickedSoloAces = [];
                for (var si = 0; si < allSoloAcePool.length && pickedSoloAces.length < 5; si++) {
                    var sa = allSoloAcePool[si].card;
                    var saNo = sa.cardNo || sa.uniqueId;
                    if (!soloAceUsedIds.has(sa.uniqueId) && !soloAceUsedNos.has(saNo)) {
                        soloAceUsedIds.add(sa.uniqueId);
                        soloAceUsedNos.add(saNo);
                        pickedSoloAces.push(allSoloAcePool[si]);
                    }
                }

                var allLeadSlots = (selectedTroopKey === 'HAMMER'
                    ? pickedLeadHammerAces.concat(pickedLeadAxeAces)
                    : pickedLeadAxeAces.concat(pickedLeadHammerAces)
                ).concat(pickedLeadFront, pickedLeadBack, pickedLeadSpeed);
                var allSoloSlots = pickedSoloAces.concat(pickedSoloFront, pickedSoloBack, pickedSoloSpeed);

                var unifiedAdj = assignUnifiedHokubatsuAdjutants(allLeadSlots, allSoloSlots, allMirrorPool, allGeneralPool, preTeisenMap, isReassign, primaryTroop, currentWeather);

                var leadFrontTroopBuffAxe = 0, leadFrontTroopBuffHam = 0;
                pickedLeadFront.forEach(function(it) {
                    var adj = unifiedAdj.leadAddedStatsMap[it.card.uniqueId] || {};
                    leadFrontTroopBuffAxe += it.evAxe.supportTMult + SharedDB.safeNum(adj.axeTBuff, SharedDB.safeNum(adj.tBuff, 0));
                    leadFrontTroopBuffHam += it.evHam.supportTMult + SharedDB.safeNum(adj.hamTBuff, SharedDB.safeNum(adj.tBuff, 0));
                });

                var leadBackTroopBuffAxe = 0, leadBackTroopBuffHam = 0;
                pickedLeadBack.forEach(function(it) {
                    var adj = unifiedAdj.leadAddedStatsMap[it.card.uniqueId] || {};
                    leadBackTroopBuffAxe += it.evAxe.supportTMult + SharedDB.safeNum(adj.axeTBuff, SharedDB.safeNum(adj.tBuff, 0));
                    leadBackTroopBuffHam += it.evHam.supportTMult + SharedDB.safeNum(adj.hamTBuff, SharedDB.safeNum(adj.tBuff, 0));
                });

                var soloFrontGenBuff = 0, soloFrontGekirei = 0;
                pickedSoloFront.forEach(function(it) {
                    var adj = unifiedAdj.soloAddedStatsMap[it.card.uniqueId] || { gBuff: 0, gkAdd: 0 };
                    soloFrontGenBuff += it.evSolo.supportGMult + adj.gBuff;
                    soloFrontGekirei += it.evSolo.rawGekirei + adj.gkAdd;
                });

                var soloBackGenBuff = 0, soloBackGekirei = 0;
                pickedSoloBack.forEach(function(it) {
                    var adj = unifiedAdj.soloAddedStatsMap[it.card.uniqueId] || { gBuff: 0, gkAdd: 0 };
                    soloBackGenBuff += it.evSolo.supportGMult + adj.gBuff;
                    soloBackGekirei += it.evSolo.rawGekirei + adj.gkAdd;
                });

                var totalCombinedScore = (selectedTroopKey === 'HAMMER'
                    ? (leadFrontTroopBuffHam + leadBackTroopBuffHam)
                    : (leadFrontTroopBuffAxe + leadBackTroopBuffAxe)) +
                    (soloFrontGenBuff + soloBackGenBuff) + ((soloFrontGekirei + soloBackGekirei) * 0.02);

                return {
                    pickedLeadAxeAces: pickedLeadAxeAces,
                    pickedLeadHammerAces: pickedLeadHammerAces,
                    pickedLeadFront: pickedLeadFront,
                    pickedLeadBack: pickedLeadBack,
                    pickedLeadSpeed: pickedLeadSpeed,
                    pickedSoloAces: pickedSoloAces,
                    pickedSoloFront: pickedSoloFront,
                    pickedSoloBack: pickedSoloBack,
                    pickedSoloSpeed: pickedSoloSpeed,
                    unifiedAdj: unifiedAdj,
                    leadFrontTroopBuffAxe: leadFrontTroopBuffAxe,
                    leadFrontTroopBuffHam: leadFrontTroopBuffHam,
                    leadBackTroopBuffAxe: leadBackTroopBuffAxe,
                    leadBackTroopBuffHam: leadBackTroopBuffHam,
                    soloFrontGenBuff: soloFrontGenBuff,
                    soloFrontGekirei: soloFrontGekirei,
                    soloBackGenBuff: soloBackGenBuff,
                    soloBackGekirei: soloBackGekirei,
                    totalCombinedScore: totalCombinedScore
                };
            }

            // Pass 1 実行
            var bestPlan = buildHokubatsuPlan(null, null);

            // Pass 2 実行
            if (isReassign && bestPlan && bestPlan.unifiedAdj) {
                var plan2 = buildHokubatsuPlan(bestPlan.unifiedAdj.leadAddedStatsMap, bestPlan.unifiedAdj.soloAddedStatsMap);
                if (plan2 && plan2.totalCombinedScore > bestPlan.totalCombinedScore) {
                    bestPlan = plan2;
                }
            }

            var pickedLeadAxeAces = bestPlan.pickedLeadAxeAces;
            var pickedLeadHammerAces = bestPlan.pickedLeadHammerAces;
            var pickedLeadFront = bestPlan.pickedLeadFront;
            var pickedLeadBack = bestPlan.pickedLeadBack;
            var pickedLeadSpeed = bestPlan.pickedLeadSpeed;
            var pickedSoloAces = bestPlan.pickedSoloAces;
            var pickedSoloFront = bestPlan.pickedSoloFront;
            var pickedSoloBack = bestPlan.pickedSoloBack;
            var pickedSoloSpeed = bestPlan.pickedSoloSpeed;
            var unifiedAdj = bestPlan.unifiedAdj;

            var leadFrontTroopBuffAxe = bestPlan.leadFrontTroopBuffAxe;
            var leadFrontTroopBuffHam = bestPlan.leadFrontTroopBuffHam;
            var leadBackTroopBuffAxe = bestPlan.leadBackTroopBuffAxe;
            var leadBackTroopBuffHam = bestPlan.leadBackTroopBuffHam;
            var leadSupportTroopBuffAxe = leadFrontTroopBuffAxe + leadBackTroopBuffAxe;
            var leadSupportTroopBuffHam = leadFrontTroopBuffHam + leadBackTroopBuffHam;

            var soloFrontGenBuff = bestPlan.soloFrontGenBuff;
            var soloFrontGekirei = bestPlan.soloFrontGekirei;
            var soloBackGenBuff = bestPlan.soloBackGenBuff;
            var soloBackGekirei = bestPlan.soloBackGekirei;
            var soloSupportGenBuff = soloFrontGenBuff + soloBackGenBuff;
            var soloTotalGekirei = soloFrontGekirei + soloBackGekirei;

            var buff10Mult = isBuff10 ? 1.1 : 1.0;

            var soloGo = isSoloGoEnabled ? SharedDB.safeNum(soloGoBuffValue, 0) : 0;
            var leadGo1 = isLeadGo1Enabled ? SharedDB.safeNum(leadGo1BuffValue, 0) : 0;
            var leadGo2 = isLeadGo2Enabled ? SharedDB.safeNum(leadGo2BuffValue, 0) : 0;
            var leadGoTotal = leadGo1 + leadGo2;

            var leadSpeedTotalPct = 0;
            pickedLeadSpeed.forEach(function(it) {
                var addSpd = (unifiedAdj.leadAddedStatsMap[it.card.uniqueId] && unifiedAdj.leadAddedStatsMap[it.card.uniqueId].spdPct) || 0;
                leadSpeedTotalPct += it.evSel.supportTroopSpeedPct + addSpd;
            });

            var leadAxeAceSummaries = pickedLeadAxeAces.map(function(ace) {
                var adj = unifiedAdj.leadAddedStatsMap[ace.card.uniqueId] || { axeTBuff: 0, gBuff: 0, spdPct: 0, atkBonus: 0 };
                var effGenAtk = SharedDB.safeNum(ace.card.baseAttack, 1000) + adj.atkBonus;
                var selfAndAdjMult = ace.evAxe.tMult + SharedDB.safeNum(adj.axeTBuff, 0);
                var totAxeMult = selfAndAdjMult + leadSupportTroopBuffAxe + leadGoTotal;
                var genMult = ace.evAxe.gMult + adj.gBuff + leadGoTotal;
                var dmgAxe = Math.floor((axeTroop.attack * troopCount * (1 + totAxeMult / 100) + effGenAtk * (1 + genMult / 100)) * buff10Mult);
                var totalSpdPct = ace.evAxe.speedPct + adj.spdPct + leadSpeedTotalPct;
                var finalTroopSpeed = Math.round(axeTroop.speed * (1 + totalSpdPct / 100) * 10) / 10;
                return {
                    item: ace,
                    dmg: dmgAxe,
                    selfAndAdjMult: selfAndAdjMult,
                    totMult: totAxeMult,
                    finalTroopSpeed: finalTroopSpeed
                };
            });
            leadAxeAceSummaries.sort(function(a, b) { return b.dmg - a.dmg; });

            var leadHammerAceSummaries = pickedLeadHammerAces.map(function(ace) {
                var adj = unifiedAdj.leadAddedStatsMap[ace.card.uniqueId] || { hamTBuff: 0, gBuff: 0, spdPct: 0, atkBonus: 0 };
                var effGenAtk = SharedDB.safeNum(ace.card.baseAttack, 1000) + adj.atkBonus;
                var selfAndAdjMult = ace.evHam.tMult + SharedDB.safeNum(adj.hamTBuff, 0);
                var totHamMult = selfAndAdjMult + leadSupportTroopBuffHam + leadGoTotal;
                var genMult = ace.evHam.gMult + adj.gBuff + leadGoTotal;
                var dmgHam = Math.floor((hammerTroop.attack * troopCount * (1 + totHamMult / 100) + effGenAtk * (1 + genMult / 100)) * buff10Mult);
                var totalSpdPct = ace.evHam.speedPct + adj.spdPct + leadSpeedTotalPct;
                var finalTroopSpeed = Math.round(hammerTroop.speed * (1 + totalSpdPct / 100) * 10) / 10;
                return {
                    item: ace,
                    dmg: dmgHam,
                    selfAndAdjMult: selfAndAdjMult,
                    totMult: totHamMult,
                    finalTroopSpeed: finalTroopSpeed
                };
            });
            leadHammerAceSummaries.sort(function(a, b) { return b.dmg - a.dmg; });

            var soloSpeedSupportPct = 0;
            var soloSpeedAdjEiBonus = 0;
            pickedSoloSpeed.forEach(function(it) {
                var adj = unifiedAdj.soloAddedStatsMap[it.card.uniqueId] || { spdPct: 0, spdBonus: 0 };
                soloSpeedSupportPct += it.evSolo.supportSpeedPct + adj.spdPct;
                soloSpeedAdjEiBonus += SharedDB.safeNum(adj.spdBonus, 0);
            });

            var calcRaireiForAce = function(aceRarity) {
                var sumRr = 0;
                pickedSoloSpeed.forEach(function(it) {
                    var skills = (it.card && it.card.skills) || [];
                    if (skills.length === 0) return;
                    var rr0 = (!isDuelSkill(skills[0])) ? HokubatsuDB.getRaireiSpeedBonus(skills[0], aceRarity) : { addSpeed: 0 };
                    var baseRr = (rr0 && rr0.addSpeed) || 0;
                    var cardRr = baseRr;
                    var isHa = SharedDB.isHaBusho(it.card);
                    var hasFukushoArr = Array.isArray(it.card.fukusho) && it.card.fukusho.length > 0;
                    var kMult = getKakuseiMult(it.card);

                    for (var k = 1; k < skills.length; k++) {
                        var sk = skills[k];
                        if (!sk) continue;
                        var sn = String(sk.name || '').trim();
                        if (sn.indexOf('覚:') === 0 || sn.indexOf('副覚:') === 0) continue;
                        if (isDuelSkill(sk)) continue;
                        var isAdj = (sn.indexOf('副:') === 0 || sn.indexOf('副変:') === 0 || sn.indexOf('副攻:') === 0 || sn.indexOf('副防:') === 0);
                        if ((isReassign || hasFukushoArr) && !isHa && isAdj) continue;

                        var isMir = !isAdj && (sn.indexOf('変:') === 0 || sn.indexOf('主将の') !== -1 || sn.indexOf('明鑑') !== -1 || sn.indexOf('王春の') !== -1 || (sn.indexOf('鏡') !== -1 && sn.indexOf('副将') === -1) || (sn.indexOf('鑑') !== -1 && sn.indexOf('副将') === -1));
                        var rri = HokubatsuDB.getRaireiSpeedBonus(sk, aceRarity);
                        if (isMir && (!rri || rri.addSpeed <= 0) && baseRr > 0) {
                            var rate = SharedDB.getMasterMirrorCopyRate(sk);
                            cardRr += (baseRr / kMult) * rate;
                        } else if (rri && rri.addSpeed > 0) {
                            cardRr += rri.addSpeed;
                        }
                    }

                    var assignedFks = unifiedAdj.assignedMap[it.card.uniqueId] || [];
                    assignedFks.forEach(function(fk) {
                        if (fk.isGeneralSkill && fk.genStats && SharedDB.safeNum(fk.genStats.soloRr, 0) > 0) {
                            cardRr += SharedDB.safeNum(fk.genStats.soloRr, 0);
                            return;
                        }
                        var inf = fk.info || SharedDB.getMirrorSkillInfo(fk);
                        if (inf && baseRr > 0 && SharedDB.safeNum(fk.copyRate, 0) > 0) {
                            cardRr += (baseRr / kMult) * (SharedDB.safeNum(fk.copyRate, 0) / 100);
                        }
                    });

                    sumRr += cardRr;
                });
                return Math.round(sumRr * 100) / 100;
            };

            var calcGekireiForAce = function(aceRarity, aceOrigCost) {
                var sumGk = 0;
                pickedSoloFront.concat(pickedSoloBack).forEach(function(it) {
                    var skills = (it.card && it.card.skills) || [];
                    if (skills.length === 0) return;
                    var gk0 = (!isDuelSkill(skills[0])) ? SharedDB.getGekireiBonus(skills[0], it.card, aceOrigCost, aceRarity) : { bonus: 0 };
                    var baseGk = (gk0 && gk0.bonus) || 0;
                    var cardGk = baseGk;
                    var isHa = SharedDB.isHaBusho(it.card);
                    var hasFukushoArr = Array.isArray(it.card.fukusho) && it.card.fukusho.length > 0;

                    for (var k = 1; k < skills.length; k++) {
                        var sk = skills[k];
                        if (!sk) continue;
                        var sn = String(sk.name || '').trim();
                        if (sn.indexOf('覚:') === 0 || sn.indexOf('副覚:') === 0) continue;
                        if (isDuelSkill(sk)) continue;
                        var isAdj = (sn.indexOf('副:') === 0 || sn.indexOf('副変:') === 0 || sn.indexOf('副攻:') === 0 || sn.indexOf('副防:') === 0);
                        if ((isReassign || hasFukushoArr) && !isHa && isAdj) continue;

                        var isMir = !isAdj && (sn.indexOf('変:') === 0 || sn.indexOf('主将の') !== -1 || sn.indexOf('明鑑') !== -1 || sn.indexOf('王春の') !== -1 || (sn.indexOf('鏡') !== -1 && sn.indexOf('副将') === -1) || (sn.indexOf('鑑') !== -1 && sn.indexOf('副将') === -1));
                        var gki = SharedDB.getGekireiBonus(sk, it.card, aceOrigCost, aceRarity);
                        if (isMir && (!gki || gki.bonus <= 0) && baseGk > 0) {
                            var rate = SharedDB.getMasterMirrorCopyRate(sk);
                            cardGk += Math.floor(baseGk * rate);
                        } else if (gki && gki.bonus > 0) {
                            cardGk += gki.bonus;
                        }
                    }

                    var assignedFks = unifiedAdj.assignedMap[it.card.uniqueId] || [];
                    assignedFks.forEach(function(fk) {
                        if (fk.isGeneralSkill && fk.genStats && SharedDB.safeNum(fk.genStats.soloGk, 0) > 0) {
                            cardGk += SharedDB.safeNum(fk.genStats.soloGk, 0);
                            return;
                        }
                        var inf = fk.info || SharedDB.getMirrorSkillInfo(fk);
                        if (inf && baseGk > 0 && SharedDB.safeNum(fk.copyRate, 0) > 0) {
                            cardGk += Math.floor(baseGk * (SharedDB.safeNum(fk.copyRate, 0) / 100));
                        }
                    });

                    sumGk += cardGk;
                });
                return Math.floor(sumGk);
            };

            var slRaireiTotal = calcRaireiForAce('SL');

            var soloAceSummaries = pickedSoloAces.map(function(ace) {
                var adj = unifiedAdj.soloAddedStatsMap[ace.card.uniqueId] || { gBuff: 0, spdPct: 0, atkBonus: 0, spdBonus: 0 };
                var aceRarity = String(ace.card.rarity || 'SL').toUpperCase();
                var aceOrigCost = SharedDB.safeNum(ace.card.originalCost !== undefined ? ace.card.originalCost : ace.card.cost, 4.5);
                var aceGkTotal = calcGekireiForAce(aceRarity, aceOrigCost);

                var effAtk = SharedDB.safeNum(ace.card.baseAttack, 1000) + adj.atkBonus + aceGkTotal;
                var totGenBuff = ace.evSolo.gMult + adj.gBuff + soloSupportGenBuff + soloGo;
                var finalDmg = Math.floor(effAtk * (1 + totGenBuff / 100) * buff10Mult);

                var aceRaireiAdd = calcRaireiForAce(aceRarity);
                var baseSpd = SharedDB.safeNum(ace.card.speed, 15);

                var raireiAddedSpd = Math.round((baseSpd + aceRaireiAdd + adj.spdBonus + soloSpeedAdjEiBonus) * 100) / 100;
                var totalSpdPct = ace.evSolo.speedPct + adj.spdPct + soloSpeedSupportPct;
                var finalSoloSpeed = Math.round(raireiAddedSpd * (1 + totalSpdPct / 100) * 10) / 10;

                return {
                    item: ace,
                    aceGekireiTotal: aceGkTotal,
                    effAtk: effAtk,
                    totGenBuff: totGenBuff,
                    finalDmg: finalDmg,
                    baseSpd: baseSpd,
                    adjSpdBonus: adj.spdBonus + soloSpeedAdjEiBonus,
                    aceRaireiAdd: aceRaireiAdd,
                    raireiAddedSpd: raireiAddedSpd,
                    totalSpdPct: totalSpdPct,
                    finalSoloSpeed: finalSoloSpeed
                };
            });

            var setup = {
                weather: currentWeather,
                selectedTroopKey: selectedTroopKey,
                primaryTroop: primaryTroop,
                troopCount: troopCount,
                buff10Mult: buff10Mult,
                soloGoBuff: soloGo,
                leadGo1Buff: leadGo1,
                leadGo2Buff: leadGo2,
                leadGoTotalBuff: leadGoTotal,
                unifiedAdj: unifiedAdj,
                leadAxeAceSummaries: leadAxeAceSummaries,
                leadHammerAceSummaries: leadHammerAceSummaries,
                pickedLeadFront: pickedLeadFront,
                pickedLeadBack: pickedLeadBack,
                pickedLeadSpeed: pickedLeadSpeed,
                leadFrontTroopBuffAxe: leadFrontTroopBuffAxe,
                leadFrontTroopBuffHam: leadFrontTroopBuffHam,
                leadBackTroopBuffAxe: leadBackTroopBuffAxe,
                leadBackTroopBuffHam: leadBackTroopBuffHam,
                leadSupportTroopBuffAxe: leadSupportTroopBuffAxe,
                leadSupportTroopBuffHam: leadSupportTroopBuffHam,
                leadSpeedTotalPct: leadSpeedTotalPct,
                soloAceSummaries: soloAceSummaries,
                pickedSoloFront: pickedSoloFront,
                pickedSoloBack: pickedSoloBack,
                pickedSoloSpeed: pickedSoloSpeed,
                soloFrontGenBuff: soloFrontGenBuff,
                soloFrontGekirei: soloFrontGekirei,
                soloBackGenBuff: soloBackGenBuff,
                soloBackGekirei: soloBackGekirei,
                soloSupportGenBuff: soloSupportGenBuff,
                soloTotalGekirei: soloTotalGekirei,
                slRaireiTotal: slRaireiTotal,
                soloSpeedSupportPct: soloSpeedSupportPct
            };

            currentHokuSetup = setup;
            render(setup);
            AppCards.setStatusLog("北伐統合最適化完了（Ver. 2.13h ／ 天候[" + wMeta.label + "]）");
        } catch (err) {
            console.error("HokubatsuEngine.run Error:", err);
            AppCards.setStatusLog("北伐計算エラー: " + err.message, true);
        }
    }

    function getDisplayCardHoku(it) {
        if (!it || !it.card) return null;
        if (it.hasTeisenkyo) {
            return Object.assign({}, it.card, { cost: 1.0, hasTeisenkyo: true });
        }
        return it.card;
    }

    function render(setup) {
        var area = document.getElementById('hokubatsuDeckResultArea');
        if (!area || !setup) return;

        var calcCostSum = function(list) {
            return list.reduce(function(s, x) { return s + SharedDB.safeNum(x.effectiveCost, 0); }, 0);
        };

        var renderGridCards = function(list, statsMap, badgeFn, borderColorClass, showScopeTag) {
            if (!list || list.length === 0) {
                return '<div class="text-xs text-gray-500 p-3 border border-dashed border-gray-800 rounded-lg text-center col-span-full">該当カードなし</div>';
            }
            return list.map(function(it) {
                var adjList = setup.unifiedAdj.assignedMap[it.card.uniqueId] || [];
                var adjStats = statsMap[it.card.uniqueId] || {};
                var badgeText = badgeFn(it, adjStats);
                var scopeHTML = '';
                if (showScopeTag) {
                    scopeHTML = it.isBound
                        ? '<div class="absolute -top-2 left-0 bg-red-600 border border-red-400 text-white text-[8px] px-1 rounded-full shadow-md z-30 font-bold pointer-events-none">拠点縛り</div>'
                        : '<div class="absolute -top-2 left-0 bg-emerald-600 border border-emerald-400 text-white text-[8px] px-1 rounded-full shadow-md z-30 font-bold pointer-events-none">全拠点系</div>';
                }
                return `
                    <div class="relative border ${borderColorClass} rounded-lg p-1.5 opacity-95 hover:opacity-100 hover:z-40 transition">
                        ${SharedUI.getCardVisualHTML(getDisplayCardHoku(it), adjList)}
                        <div class="absolute -top-2 -right-2 bg-black border ${borderColorClass} text-white text-[8px] px-1.5 py-0.5 rounded-full shadow-md z-10 font-mono text-center leading-tight pointer-events-none">
                            ${badgeText}
                        </div>
                        ${scopeHTML}
                    </div>
                `;
            }).join('');
        };

        var weatherBtnsHTML = WEATHER_ORDER.map(function(wk) {
            var wm = WEATHER_META[wk];
            var isCur = (setup.weather === wk);
            var cls = isCur
                ? ('px-3 py-1.5 rounded-lg text-xs transition cursor-pointer ' + wm.activeCls)
                : 'px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-800 text-gray-400 hover:text-white border border-gray-700 transition cursor-pointer';
            return '<button type="button" onclick="HokubatsuEngine.setWeather(\'' + wk + '\')" class="' + cls + '">' + wm.label + '</button>';
        }).join('');

        var envControlBarHTML = `
            <div class="bg-sangoku-dark border border-gray-700 p-4 rounded-2xl shadow-lg grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div class="lg:col-span-4 bg-black/50 border border-gray-800 rounded-xl p-3">
                    <div class="flex items-center justify-between mb-2">
                        <span class="text-xs font-bold text-amber-300"><i class="fa-solid fa-cloud-sun-rain mr-1.5"></i>北伐 天候（全陣共通）</span>
                        <span class="text-[11px] font-mono text-gray-300">現在: <b class="text-white">${WEATHER_META[setup.weather].label}</b></span>
                    </div>
                    <div class="grid grid-cols-4 gap-1.5">
                        ${weatherBtnsHTML}
                    </div>
                </div>

                <div class="lg:col-span-8 bg-black/50 border border-gray-800 rounded-xl p-3 space-y-2">
                    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-1.5">
                        <span class="text-xs font-bold text-cyan-300"><i class="fa-solid fa-bullhorn mr-1.5"></i>北伐専用 号令設定</span>
                        <div class="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                            <span class="bg-amber-950/70 border border-amber-500/40 text-amber-200 px-2 py-0.5 rounded">引率号令合計: <b>+${setup.leadGoTotalBuff.toLocaleString()}%</b></span>
                            <span class="bg-red-950/70 border border-red-500/40 text-red-200 px-2 py-0.5 rounded">単騎号令: <b>+${setup.soloGoBuff.toLocaleString()}%</b></span>
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                        <div class="flex items-center justify-between bg-gray-900/90 border border-gray-700 rounded-lg px-2.5 py-1.5 gap-1.5">
                            <button type="button" onclick="HokubatsuEngine.setLeadGo1Enabled(${!isLeadGo1Enabled})" class="px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${isLeadGo1Enabled ? 'bg-amber-500 text-black' : 'bg-gray-700 text-gray-400'}">
                                ${isLeadGo1Enabled ? 'ON' : 'OFF'}
                            </button>
                            <span class="text-[11px] text-amber-200 font-bold truncate" title="兵士突撃の号令（最大5500%）">兵士突撃</span>
                            <div class="flex items-center">
                                <input type="number" min="0" max="5500" step="100" value="${leadGo1BuffValue}" onchange="HokubatsuEngine.updateLeadGo1Buff(this.value)" class="w-16 bg-black border border-gray-600 rounded px-1.5 py-0.5 text-right font-mono text-amber-300 text-xs">
                                <span class="text-[10px] text-gray-400 ml-0.5">%</span>
                            </div>
                        </div>

                        <div class="flex items-center justify-between bg-gray-900/90 border border-gray-700 rounded-lg px-2.5 py-1.5 gap-1.5">
                            <button type="button" onclick="HokubatsuEngine.setLeadGo2Enabled(${!isLeadGo2Enabled})" class="px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${isLeadGo2Enabled ? 'bg-orange-500 text-black' : 'bg-gray-700 text-gray-400'}">
                                ${isLeadGo2Enabled ? 'ON' : 'OFF'}
                            </button>
                            <span class="text-[11px] text-orange-200 font-bold truncate" title="北伐・兵士突撃の号令（最大5500%）">北伐・兵士突撃</span>
                            <div class="flex items-center">
                                <input type="number" min="0" max="5500" step="100" value="${leadGo2BuffValue}" onchange="HokubatsuEngine.updateLeadGo2Buff(this.value)" class="w-16 bg-black border border-gray-600 rounded px-1.5 py-0.5 text-right font-mono text-orange-300 text-xs">
                                <span class="text-[10px] text-gray-400 ml-0.5">%</span>
                            </div>
                        </div>

                        <div class="flex items-center justify-between bg-gray-900/90 border border-gray-700 rounded-lg px-2.5 py-1.5 gap-1.5">
                            <button type="button" onclick="HokubatsuEngine.setSoloGoEnabled(${!isSoloGoEnabled})" class="px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${isSoloGoEnabled ? 'bg-red-600 text-white' : 'bg-gray-700 text-gray-400'}">
                                ${isSoloGoEnabled ? 'ON' : 'OFF'}
                            </button>
                            <span class="text-[11px] text-red-200 font-bold truncate" title="武将突撃の号令（最大7000%）">武将突撃(単騎)</span>
                            <div class="flex items-center">
                                <input type="number" min="0" max="7000" step="100" value="${soloGoBuffValue}" onchange="HokubatsuEngine.updateSoloGoBuff(this.value)" class="w-16 bg-black border border-gray-600 rounded px-1.5 py-0.5 text-right font-mono text-red-300 text-xs">
                                <span class="text-[10px] text-gray-400 ml-0.5">%</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

        var renderTroopAceCards = function(summaries, labelPrefix, troopLabel, borderCls, headerTextCls, boxBgCls, boxBorderCls, boxLabelCls) {
            if (!summaries || summaries.length === 0) {
                return '<div class="text-xs text-gray-500 p-4 border border-dashed border-gray-800 rounded-lg text-center col-span-full">該当する' + troopLabel + '引率エースがありません</div>';
            }
            return summaries.map(function(s, idx) {
                var adjList = setup.unifiedAdj.assignedMap[s.item.card.uniqueId] || [];
                return `
                    <div class="bg-black/60 border-2 ${borderCls} rounded-xl p-2.5 flex flex-col justify-between shadow-lg">
                        <div class="flex items-center justify-between text-[11px] font-bold ${headerTextCls} pb-1.5 mb-1.5 border-b border-gray-800">
                            <span>${labelPrefix} ${idx + 1}</span>
                            <span class="text-[10px] text-cyan-300 font-mono">速 ${s.finalTroopSpeed}</span>
                        </div>
                        <div class="hover:z-40 relative">
                            ${SharedUI.getCardVisualHTML(getDisplayCardHoku(s.item), adjList)}
                        </div>
                        <div class="mt-2 pt-1.5 border-t border-gray-800 font-mono text-[10px] space-y-1">
                            <div class="flex justify-between items-center ${boxBgCls} px-1.5 py-0.5 rounded border ${boxBorderCls}">
                                <span class="${boxLabelCls} font-bold">主将+副将:</span>
                                <span class="text-amber-300 font-extrabold">+${SharedDB.formatBuffNum(s.selfAndAdjMult)}%</span>
                            </div>
                            <div class="flex justify-between items-center bg-gray-900/70 px-1.5 py-0.5 rounded border border-gray-700/60 text-[9px]">
                                <span class="text-gray-400">${troopLabel}(10万):</span>
                                <span class="text-white font-bold">${s.dmg.toLocaleString()}</span>
                            </div>
                            <div class="text-right text-[9px] text-gray-400">
                                総兵バフ: +${SharedDB.formatBuffNum(s.totMult)}%
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        };

        var axeAceBlockHTML = `
            <div>
                <div class="text-sm font-bold text-orange-300 mb-2.5 border-l-4 border-orange-500 pl-2 flex flex-wrap items-center justify-between gap-2">
                    <span>戦斧兵（斧兵）専用 引率エース 5人（10万引率・号令+${setup.leadGoTotalBuff.toLocaleString()}%反映）</span>
                    <span class="text-[11px] font-mono text-gray-400">※斧兵/鋭兵/全兵スキル持ちから専用選出</span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                    ${renderTroopAceCards(setup.leadAxeAceSummaries, '斧エース', '戦斧兵', 'border-orange-500/70', 'text-orange-300', 'bg-orange-950/50', 'border-orange-500/30', 'text-orange-300')}
                </div>
            </div>
        `;

        var hammerAceBlockHTML = `
            <div>
                <div class="text-sm font-bold text-sky-300 mb-2.5 border-l-4 border-sky-500 pl-2 flex flex-wrap items-center justify-between gap-2">
                    <span>大錘兵（錘兵）専用 引率エース 5人（10万引率・号令+${setup.leadGoTotalBuff.toLocaleString()}%反映）</span>
                    <span class="text-[11px] font-mono text-gray-400">※錘兵/鋭兵/全兵スキル持ちから専用選出</span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                    ${renderTroopAceCards(setup.leadHammerAceSummaries, '錘エース', '大錘兵', 'border-sky-500/70', 'text-sky-300', 'bg-sky-950/50', 'border-sky-500/30', 'text-sky-300')}
                </div>
            </div>
        `;

        var orderedLeadAceBlocksHTML = (setup.selectedTroopKey === 'HAMMER')
            ? (hammerAceBlockHTML + axeAceBlockHTML)
            : (axeAceBlockHTML + hammerAceBlockHTML);

        var soloAcesHTML = setup.soloAceSummaries.map(function(s, idx) {
            var adjList = setup.unifiedAdj.assignedMap[s.item.card.uniqueId] || [];
            var tooltipSpd = "素速度" + s.baseSpd + " + 雷令" + s.aceRaireiAdd;
            if (s.adjSpdBonus > 0) tooltipSpd += " + 鋭" + Math.round(s.adjSpdBonus * 10) / 10;
            tooltipSpd += " = " + s.raireiAddedSpd + " × (1 + " + SharedDB.formatBuffNum(s.totalSpdPct) + "%)";

            return `
                <div class="bg-black/60 border-2 border-red-500/70 rounded-xl p-2.5 flex flex-col justify-between shadow-lg">
                    <div class="flex items-center justify-between text-[11px] font-bold text-red-300 pb-1.5 mb-1.5 border-b border-red-500/30">
                        <span>単騎エース ${idx + 1}</span>
                        <span class="text-[10px] text-cyan-300 font-mono font-bold">速度 ${s.finalSoloSpeed}</span>
                    </div>
                    <div class="hover:z-40 relative">
                        ${SharedUI.getCardVisualHTML(getDisplayCardHoku(s.item), adjList)}
                    </div>
                    <div class="mt-2 pt-1.5 border-t border-gray-800 font-mono text-[10px] space-y-1">
                        <div class="flex justify-between items-center bg-red-950/50 px-1.5 py-0.5 rounded border border-red-500/30">
                            <span class="text-red-300 font-bold">単騎火力:</span>
                            <span class="text-white font-bold">${s.finalDmg.toLocaleString()}</span>
                        </div>
                        <div class="flex justify-between items-center bg-cyan-950/50 px-1.5 py-0.5 rounded border border-cyan-500/30 cursor-help" title="${tooltipSpd}">
                            <span class="text-cyan-300 font-bold">雷令+${s.aceRaireiAdd}:</span>
                            <span class="text-amber-300 font-bold">速 ${s.finalSoloSpeed}</span>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        var btnLeadCls = (activeSubView === 'LEAD')
            ? "flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-extrabold bg-gradient-to-r from-amber-500 to-orange-600 text-black shadow-lg cursor-pointer transition flex items-center justify-center space-x-2"
            : "flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold text-gray-400 hover:text-white hover:bg-gray-800/60 cursor-pointer transition flex items-center justify-center space-x-2";
        var btnSoloCls = (activeSubView === 'SOLO')
            ? "flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-extrabold bg-gradient-to-r from-red-600 to-rose-600 text-white shadow-lg cursor-pointer transition flex items-center justify-center space-x-2"
            : "flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold text-gray-400 hover:text-white hover:bg-gray-800/60 cursor-pointer transition flex items-center justify-center space-x-2";
        var btnBothCls = (activeSubView === 'BOTH')
            ? "py-2.5 px-4 rounded-xl text-xs font-extrabold bg-purple-600 text-white shadow-lg cursor-pointer transition flex items-center justify-center space-x-1.5"
            : "py-2.5 px-4 rounded-xl text-xs font-bold text-gray-400 hover:text-white hover:bg-gray-800/60 cursor-pointer transition flex items-center justify-center space-x-1.5";

        var subViewBarHTML = `
            <div class="bg-sangoku-dark border border-gray-800 p-2 rounded-2xl shadow-md flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <button type="button" onclick="HokubatsuEngine.setSubView('LEAD')" class="${btnLeadCls}">
                    <i class="fa-solid fa-users-rays"></i>
                    <span>引率セット表示（斧5人・錘5人 ＋ 前衛・後衛・速度 3デッキ）</span>
                </button>
                <button type="button" onclick="HokubatsuEngine.setSubView('SOLO')" class="${btnSoloCls}">
                    <i class="fa-solid fa-person-running"></i>
                    <span>単騎セット表示（エース5人 ＋ 前衛・後衛・速度 3デッキ）</span>
                </button>
                <button type="button" onclick="HokubatsuEngine.setSubView('BOTH')" class="${btnBothCls}">
                    <i class="fa-solid fa-layer-group"></i>
                    <span>全6デッキ表示</span>
                </button>
            </div>
        `;

        var leadSectionHTML = `
            <div class="bg-sangoku-dark border-2 border-amber-500/50 p-5 rounded-2xl shadow-xl space-y-6">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-4">
                    <div class="w-full">
                        <div class="flex flex-wrap items-center gap-2 mb-2">
                            <span class="bg-amber-500 text-black text-xs font-extrabold px-2.5 py-0.5 rounded">北伐・引率デッキ</span>
                            <span class="bg-gray-800 border border-gray-600 text-amber-300 text-xs font-mono font-bold px-2 py-0.5 rounded">天候: ${WEATHER_META[setup.weather].label} / 号令合計: +${setup.leadGoTotalBuff.toLocaleString()}%</span>
                            <h3 class="text-lg font-bold text-white">兵科別 引率エース（斧5人・錘5人）＆ 掩護陣 3デッキ（30枠）</h3>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-black/50 p-3 rounded-xl border border-gray-800 font-mono text-xs mt-2">
                            <div class="bg-amber-950/30 border border-amber-500/40 rounded-lg p-2">
                                <div class="text-[10px] text-amber-300 font-bold mb-0.5">1. 前衛陣 攻撃合計値（拠点縛り優先＋余り全拠点）</div>
                                <div class="text-white font-bold">斧兵: <span class="text-orange-400">+${SharedDB.formatBuffNum(setup.leadFrontTroopBuffAxe)}%</span> / 大錘: <span class="text-sky-400">+${SharedDB.formatBuffNum(setup.leadFrontTroopBuffHam)}%</span></div>
                            </div>
                            <div class="bg-emerald-950/30 border border-emerald-500/40 rounded-lg p-2">
                                <div class="text-[10px] text-emerald-300 font-bold mb-0.5">2. 後衛陣 攻撃合計値（拠点縛りなし）</div>
                                <div class="text-white font-bold">斧兵: <span class="text-orange-400">+${SharedDB.formatBuffNum(setup.leadBackTroopBuffAxe)}%</span> / 大錘: <span class="text-sky-400">+${SharedDB.formatBuffNum(setup.leadBackTroopBuffHam)}%</span></div>
                            </div>
                            <div class="bg-cyan-950/30 border border-cyan-500/40 rounded-lg p-2">
                                <div class="text-[10px] text-cyan-300 font-bold mb-0.5">3. 速度陣 速度合計値（パッシブのみ）</div>
                                <div class="text-cyan-300 font-bold text-sm">部隊速度 +${SharedDB.formatBuffNum(setup.leadSpeedTotalPct)}%</div>
                            </div>
                        </div>
                    </div>
                </div>

                ${orderedLeadAceBlocksHTML}

                <div class="border border-gray-800 rounded-xl p-4 bg-gray-900/50">
                    <div class="flex flex-wrap justify-between items-center gap-2 text-sm font-bold text-white mb-2 pb-1.5 border-b border-gray-800">
                        <span><i class="fa-solid fa-hand-fist text-amber-400 mr-1.5"></i>1. 引率・前衛掩護陣（拠点縛り優先配置 / ${setup.pickedLeadFront.length} / 10枠）</span>
                        <div class="flex flex-wrap items-center gap-3 text-xs font-mono">
                            <span class="bg-amber-950/70 border border-amber-500/40 text-amber-200 px-2 py-0.5 rounded">攻撃合計(拠点縛り含): 斧+${SharedDB.formatBuffNum(setup.leadFrontTroopBuffAxe)}% / 大錘+${SharedDB.formatBuffNum(setup.leadFrontTroopBuffHam)}%</span>
                            <span class="text-amber-300">コスト: ${calcCostSum(setup.pickedLeadFront).toFixed(1)} / 25.0</span>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        ${renderGridCards(setup.pickedLeadFront, setup.unifiedAdj.leadAddedStatsMap, function(it, adj) {
                            return '斧+' + SharedDB.formatBuffNum(it.evAxe.supportTMult + SharedDB.safeNum(adj.axeTBuff, SharedDB.safeNum(adj.tBuff, 0))) + '%';
                        }, 'border-amber-400', true)}
                    </div>
                </div>

                <div class="border border-gray-800 rounded-xl p-4 bg-gray-900/50">
                    <div class="flex flex-wrap justify-between items-center gap-2 text-sm font-bold text-white mb-2 pb-1.5 border-b border-gray-800">
                        <span><i class="fa-solid fa-bolt text-emerald-400 mr-1.5"></i>2. 引率・後衛掩護陣（拠点縛りなし専用 / ${setup.pickedLeadBack.length} / 10枠）</span>
                        <div class="flex flex-wrap items-center gap-3 text-xs font-mono">
                            <span class="bg-emerald-950/70 border border-emerald-500/40 text-emerald-200 px-2 py-0.5 rounded">攻撃合計(拠点縛り含まず): 斧+${SharedDB.formatBuffNum(setup.leadBackTroopBuffAxe)}% / 大錘+${SharedDB.formatBuffNum(setup.leadBackTroopBuffHam)}%</span>
                            <span class="text-emerald-300">コスト: ${calcCostSum(setup.pickedLeadBack).toFixed(1)} / 25.0</span>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        ${renderGridCards(setup.pickedLeadBack, setup.unifiedAdj.leadAddedStatsMap, function(it, adj) {
                            return '斧+' + SharedDB.formatBuffNum(it.evAxe.supportTMult + SharedDB.safeNum(adj.axeTBuff, SharedDB.safeNum(adj.tBuff, 0))) + '%';
                        }, 'border-emerald-500', true)}
                    </div>
                </div>

                <div class="border border-gray-800 rounded-xl p-4 bg-gray-900/50">
                    <div class="flex flex-wrap justify-between items-center gap-2 text-sm font-bold text-white mb-2 pb-1.5 border-b border-gray-800">
                        <span><i class="fa-solid fa-wind text-cyan-400 mr-1.5"></i>3. 引率・速度掩護陣（パッシブ速度上昇のみ・副将も速度スキル限定 / ${setup.pickedLeadSpeed.length} / 10枠）</span>
                        <div class="flex flex-wrap items-center gap-3 text-xs font-mono">
                            <span class="bg-cyan-950/70 border border-cyan-500/40 text-cyan-200 px-2 py-0.5 rounded">速度合計値: 部隊速度 +${SharedDB.formatBuffNum(setup.leadSpeedTotalPct)}%</span>
                            <span class="text-cyan-300">コスト: ${calcCostSum(setup.pickedLeadSpeed).toFixed(1)} / 25.0</span>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        ${renderGridCards(setup.pickedLeadSpeed, setup.unifiedAdj.leadAddedStatsMap, function(it, adj) {
                            return '速+' + SharedDB.formatBuffNum(it.evSel.supportTroopSpeedPct + (adj.spdPct || 0)) + '%';
                        }, 'border-cyan-500', false)}
                    </div>
                </div>
            </div>
        `;

        var soloFrontSummaryStr = '+' + SharedDB.formatBuffNum(setup.soloFrontGenBuff) + '%' + (setup.soloFrontGekirei > 0 ? ' (檄+' + setup.soloFrontGekirei.toLocaleString() + ')' : '');
        var soloBackSummaryStr = '+' + SharedDB.formatBuffNum(setup.soloBackGenBuff) + '%' + (setup.soloBackGekirei > 0 ? ' (檄+' + setup.soloBackGekirei.toLocaleString() + ')' : '');

        var soloSectionHTML = `
            <div class="bg-sangoku-dark border-2 border-red-500/50 p-5 rounded-2xl shadow-xl space-y-6">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-4">
                    <div class="w-full">
                        <div class="flex flex-wrap items-center gap-2 mb-2">
                            <span class="bg-red-600 text-white text-xs font-extrabold px-2.5 py-0.5 rounded">北伐・単騎デッキ</span>
                            <span class="bg-gray-800 border border-gray-600 text-red-300 text-xs font-mono font-bold px-2 py-0.5 rounded">天候: ${WEATHER_META[setup.weather].label} / 武将突撃号令: +${setup.soloGoBuff.toLocaleString()}%</span>
                            <h3 class="text-lg font-bold text-white">単騎エース 5人 ＆ 掩護陣 3デッキ（30枠）</h3>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-black/50 p-3 rounded-xl border border-gray-800 font-mono text-xs mt-2">
                            <div class="bg-red-950/30 border border-red-500/40 rounded-lg p-2">
                                <div class="text-[10px] text-red-300 font-bold mb-0.5">1. 前衛陣 攻撃合計値（拠点縛り優先＋余り全拠点）</div>
                                <div class="text-red-300 font-bold text-sm">武将攻撃 ${soloFrontSummaryStr}</div>
                            </div>
                            <div class="bg-emerald-950/30 border border-emerald-500/40 rounded-lg p-2">
                                <div class="text-[10px] text-emerald-300 font-bold mb-0.5">2. 後衛陣 攻撃合計値（拠点縛りなし）</div>
                                <div class="text-emerald-300 font-bold text-sm">武将攻撃 ${soloBackSummaryStr}</div>
                            </div>
                            <div class="bg-cyan-950/30 border border-cyan-500/40 rounded-lg p-2">
                                <div class="text-[10px] text-cyan-300 font-bold mb-0.5">3. 速度陣 速度合計値（パッシブのみ）</div>
                                <div class="text-cyan-300 font-bold text-sm">雷令(SL) +${setup.slRaireiTotal} / 速度 +${SharedDB.formatBuffNum(setup.soloSpeedSupportPct)}%</div>
                            </div>
                        </div>
                    </div>
                </div>

                <div>
                    <div class="text-sm font-bold text-red-300 mb-2.5 border-l-4 border-red-500 pl-2">単騎エース 5人（最終火力[号令+${setup.soloGoBuff.toLocaleString()}%反映] ＆ 最終移動速度）</div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                        ${soloAcesHTML}
                    </div>
                </div>

                <div class="border border-gray-800 rounded-xl p-4 bg-gray-900/50">
                    <div class="flex flex-wrap justify-between items-center gap-2 text-sm font-bold text-white mb-2 pb-1.5 border-b border-gray-800">
                        <span><i class="fa-solid fa-hand-fist text-red-400 mr-1.5"></i>1. 単騎・前衛掩護陣（拠点縛り優先配置 / ${setup.pickedSoloFront.length} / 10枠）</span>
                        <div class="flex flex-wrap items-center gap-3 text-xs font-mono">
                            <span class="bg-red-950/70 border border-red-500/40 text-red-200 px-2 py-0.5 rounded">攻撃合計(拠点縛り含): 武将攻撃 ${soloFrontSummaryStr}</span>
                            <span class="text-red-300">コスト: ${calcCostSum(setup.pickedSoloFront).toFixed(1)} / 25.0</span>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        ${renderGridCards(setup.pickedSoloFront, setup.unifiedAdj.soloAddedStatsMap, function(it, adj) {
                            var totGk = it.evSolo.rawGekirei + (adj.gkAdd || 0);
                            if (totGk > 0) return '檄+' + totGk.toLocaleString();
                            return '将+' + SharedDB.formatBuffNum(it.evSolo.supportGMult + (adj.gBuff || 0)) + '%';
                        }, 'border-red-400', true)}
                    </div>
                </div>

                <div class="border border-gray-800 rounded-xl p-4 bg-gray-900/50">
                    <div class="flex flex-wrap justify-between items-center gap-2 text-sm font-bold text-white mb-2 pb-1.5 border-b border-gray-800">
                        <span><i class="fa-solid fa-bolt text-emerald-400 mr-1.5"></i>2. 単騎・後衛掩護陣（拠点縛りなし専用 / ${setup.pickedSoloBack.length} / 10枠）</span>
                        <div class="flex flex-wrap items-center gap-3 text-xs font-mono">
                            <span class="bg-emerald-950/70 border border-emerald-500/40 text-emerald-200 px-2 py-0.5 rounded">攻撃合計(拠点縛り含まず): 武将攻撃 ${soloBackSummaryStr}</span>
                            <span class="text-emerald-300">コスト: ${calcCostSum(setup.pickedSoloBack).toFixed(1)} / 25.0</span>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        ${renderGridCards(setup.pickedSoloBack, setup.unifiedAdj.soloAddedStatsMap, function(it, adj) {
                            var totGk = it.evSolo.rawGekirei + (adj.gkAdd || 0);
                            if (totGk > 0) return '檄+' + totGk.toLocaleString();
                            return '将+' + SharedDB.formatBuffNum(it.evSolo.supportGMult + (adj.gBuff || 0)) + '%';
                        }, 'border-emerald-500', true)}
                    </div>
                </div>

                <div class="border border-gray-800 rounded-xl p-4 bg-gray-900/50">
                    <div class="flex flex-wrap justify-between items-center gap-2 text-sm font-bold text-white mb-2 pb-1.5 border-b border-gray-800">
                        <span><i class="fa-solid fa-bolt-lightning text-cyan-400 mr-1.5"></i>3. 単騎・速度掩護陣（パッシブ雷令・パッシブ速度%のみ・副将も速度/雷令限定 / ${setup.pickedSoloSpeed.length} / 10枠）</span>
                        <div class="flex flex-wrap items-center gap-3 text-xs font-mono">
                            <span class="bg-cyan-950/70 border border-cyan-500/40 text-cyan-200 px-2 py-0.5 rounded">速度合計値: 雷令(SL) +${setup.slRaireiTotal} / 速度 +${SharedDB.formatBuffNum(setup.soloSpeedSupportPct)}%</span>
                            <span class="text-cyan-300">コスト: ${calcCostSum(setup.pickedSoloSpeed).toFixed(1)} / 25.0</span>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        ${renderGridCards(setup.pickedSoloSpeed, setup.unifiedAdj.soloAddedStatsMap, function(it, adj) {
                            var totRr = Math.round((it.evSolo.rawRairei + (adj.rrAdd || 0)) * 100) / 100;
                            var totSpd = it.evSolo.supportSpeedPct + (adj.spdPct || 0);
                            if (totRr > 0 && totSpd > 0) return '雷(SL)+' + totRr + ' / 速+' + SharedDB.formatBuffNum(totSpd) + '%';
                            if (totRr > 0) return '雷令(SL) 素速+' + totRr;
                            return '速+' + SharedDB.formatBuffNum(totSpd) + '%';
                        }, 'border-cyan-500', false)}
                    </div>
                </div>
            </div>
        `;

        var visibleBodyHTML = '';
        if (activeSubView === 'LEAD') visibleBodyHTML = leadSectionHTML;
        else if (activeSubView === 'SOLO') visibleBodyHTML = soloSectionHTML;
        else visibleBodyHTML = leadSectionHTML + soloSectionHTML;

        area.className = "space-y-6 animate-flash";
        area.innerHTML = `
            ${envControlBarHTML}
            ${subViewBarHTML}
            ${visibleBodyHTML}
        `;
    }

    return {
        run: run,
        setWeather: function(w) {
            if (!WEATHER_META[w]) return;
            currentWeather = w;
            run(false);
        },
        setSoloGoEnabled: function(val) {
            isSoloGoEnabled = Boolean(val);
            fastUpdateHokuMultipliers();
        },
        updateSoloGoBuff: function(val) {
            soloGoBuffValue = Math.max(0, Math.min(7000, SharedDB.safeNum(val, 7000)));
            fastUpdateHokuMultipliers();
        },
        setLeadGo1Enabled: function(val) {
            isLeadGo1Enabled = Boolean(val);
            fastUpdateHokuMultipliers();
        },
        updateLeadGo1Buff: function(val) {
            leadGo1BuffValue = Math.max(0, Math.min(5500, SharedDB.safeNum(val, 5500)));
            fastUpdateHokuMultipliers();
        },
        setLeadGo2Enabled: function(val) {
            isLeadGo2Enabled = Boolean(val);
            fastUpdateHokuMultipliers();
        },
        updateLeadGo2Buff: function(val) {
            leadGo2BuffValue = Math.max(0, Math.min(5500, SharedDB.safeNum(val, 5500)));
            fastUpdateHokuMultipliers();
        },
        setSubView: function(view) {
            activeSubView = view || 'LEAD';
            if (currentHokuSetup) render(currentHokuSetup);
        },
        setBuff10: function(val) {
            isBuff10 = Boolean(val);
            var btnOff = document.getElementById('btnHokuBuff10Off');
            var btnOn = document.getElementById('btnHokuBuff10On');
            if (isBuff10) {
                if (btnOff) btnOff.className = "py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
                if (btnOn) btnOn.className = "py-1 text-xs font-bold rounded-lg transition bg-red-600 text-white shadow cursor-pointer";
            } else {
                if (btnOff) btnOff.className = "py-1 text-xs font-bold rounded-lg transition bg-gray-700 text-white shadow cursor-pointer";
                if (btnOn) btnOn.className = "py-1 text-xs font-bold rounded-lg transition text-gray-400 hover:text-white cursor-pointer";
            }
            fastUpdateHokuMultipliers();
        }
    };
})();