/**
 * Poderes gerais ligados a uma raça (Heróis de Arton: "Arma Amada (Anão)", "Citadino (Humano)"…).
 * Nos compêndios eles são poderes gerais cujo subtipo é o nome da raça. Só aparecem nas listas
 * de escolha para personagens dessa raça. Funções puras, sem Foundry.
 */
import { normalizar } from "./regras.js";

/** Subtipos que valem para mais de uma raça. */
const GRUPOS_DE_RACAS = { suraggel: ["aggelus", "sulfure"] };

/**
 * Poderes de raça de outras raças que estas raças também podem escolher (tabela "Poderes de Raça").
 * Nome do poder sem o complemento: "Entre as Pernas" vale por "Entre as Pernas (Hynne)". Os compêndios
 * têm uma versão por raça (mesmo texto); só uma aparece, a primeira encontrada.
 * Familiar de Água e Familiar de Fogo são poderes do construtor (scripts/dados.js), com a raça no subtipo.
 */
export const PODERES_DE_OUTRAS_RACAS = {
	"Drigg": ["Entre as Pernas", "Faro Aprimorado"],
	"Elfo-do-Gelo": ["Arquearia Élfica"],
	"Khelk'kar": ["Fúria Aterrorizante"],
	"Lâmia": ["Estirpe Arcana", "Herança Erudita"],
	"Manotauro": ["Cascos Poderosos", "Marrada Poderosa"],
	"Salamandra": ["Magia Ofídica"],
	"Vampiro": ["Citadino"]
};

const nomeBase = (nome) => normalizar(nome).replace(/\s*\([^)]*\)\s*$/, "").trim();

/**
 * Formas de nome pelas quais um subtipo pode se referir à raça:
 * "Nagah (Fêmea)" → "nagah"; "Moreau - Herança do Lobo" → "moreau do lobo" e "moreau".
 */
function formasDaRaca(nome) {
	const n = normalizar(nome);
	const formas = new Set([n]);
	const semParenteses = n.replace(/\s*\([^)]*\)\s*$/, "").trim();
	formas.add(semParenteses);
	const heranca = /^(.+?)\s*-\s*heranca\s+(d[aeo]s?\s+.+)$/.exec(semParenteses);
	if (heranca) {
		formas.add(`${heranca[1]} ${heranca[2]}`);
		formas.add(heranca[1]);
	}
	return formas;
}

const cache = new WeakMap();

/** Índice das raças conhecidas (sistema, suplemento e construtor), calculado uma vez por carga dos dados. */
function indice(dados) {
	if (cache.has(dados)) return cache.get(dados);
	const conhecidas = new Set(Object.keys(GRUPOS_DE_RACAS));
	for (const r of dados.racas ?? []) for (const f of formasDaRaca(r.name)) conhecidas.add(f);
	// poderes de outras raças: forma da raça → nomes base; e a versão escolhida de cada nome (a primeira
	// versão racial geral nos dados: "Entre as Pernas (Hynne)" antes da do goblin)
	const extras = new Map();
	for (const [raca, nomes] of Object.entries(PODERES_DE_OUTRAS_RACAS)) extras.set(normalizar(raca), new Set(nomes.map(nomeBase)));
	const procurados = new Set([...extras.values()].flatMap((s) => [...s]));
	const versao = new Map();
	for (const p of dados.poderes ?? []) {
		if (p?.system?.tipo !== "geral" || !String(p.system?.subtipo ?? "").trim()) continue;
		const base = nomeBase(p.name);
		if (procurados.has(base) && !versao.has(base)) versao.set(base, p.uuid);
	}
	const idx = { conhecidas, extras, versao };
	cache.set(dados, idx);
	return idx;
}

/**
 * Raças a que o poder geral pertence (formas normalizadas); vazio se não for um poder racial.
 * "Qareen de Luz" → "qareen de luz" não é raça, mas "qareen" é: o poder vale para qareen.
 * Subtipo com várias raças separadas por vírgula ("Nagah, Salamandra"): vale para qualquer uma delas.
 */
export function racasDoPoder(dados, poder) {
	if (poder?.system?.tipo !== "geral") return [];
	const { conhecidas } = indice(dados);
	const racas = [];
	for (const parte of String(poder.system?.subtipo ?? "").split(",")) {
		const s = normalizar(parte);
		if (!s) continue;
		if (conhecidas.has(s)) racas.push(s);
		else {
			const prefixo = /^(.+?)\s+d[aeo]s?\s+/.exec(s)?.[1];
			if (prefixo && conhecidas.has(prefixo)) racas.push(prefixo);
		}
	}
	return racas;
}

/** Primeira raça a que o poder geral pertence, ou null se não for um poder racial. */
export function racaDoPoder(dados, poder) {
	return racasDoPoder(dados, poder)[0] ?? null;
}

/** Formas de nome da raça do personagem (inclui a raça base de variantes e grupos como Suraggel). */
function formasDoPersonagem(dados, raca) {
	if (!raca) return new Set();
	const nome = typeof raca === "string" ? raca : raca.name;
	const doc = typeof raca === "string" ? (dados.racas ?? []).find((r) => normalizar(r.name) === normalizar(nome)) : raca;
	const formas = formasDaRaca(nome);
	if (doc?.varianteDe) for (const f of formasDaRaca(doc.varianteDe)) formas.add(f);
	for (const [grupo, membros] of Object.entries(GRUPOS_DE_RACAS)) {
		if (membros.some((m) => formas.has(m))) formas.add(grupo);
	}
	return formas;
}

/**
 * O poder pode aparecer para um personagem dessa raça? Poderes que não são raciais sempre podem.
 * @param {object|string|null} raca  documento da raça, ou o nome; sem raça, nenhum poder racial aparece
 */
export function poderRacialPermitido(dados, poder, raca) {
	const donos = racasDoPoder(dados, poder);
	if (!donos.length) return true;
	const formas = formasDoPersonagem(dados, raca);
	if (donos.some((d) => formas.has(d))) return true;
	// poder de outra raça liberado para a raça do personagem (só uma versão de cada)
	const { extras, versao } = indice(dados);
	const base = nomeBase(poder.name);
	if (versao.get(base) !== poder.uuid) return false;
	return [...formas].some((f) => extras.get(f)?.has(base));
}
