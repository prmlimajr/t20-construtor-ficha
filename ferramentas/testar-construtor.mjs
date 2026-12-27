/**
 * Teste do construtor (wizard de criação) fora do Foundry: carrega o wizard de verdade, com os dados
 * carregados pelo carregarDados real (compêndios do sistema lidos do disco e, se houver o cache, os do
 * Suplementos de Arton), preenche personagens de exemplo e compara com o retrato salvo:
 * passos, pendência de cada passo, plano final (o que vai para a ficha) e se cada tela monta sem erro.
 *
 * Uso: node ferramentas/testar-construtor.mjs [--atualizar] [--sistema=caminho do repositório Tormenta20] [-v]
 *   --atualizar  grava o retrato atual em ferramentas/retratos/construtor.json (depois de conferir a mudança)
 *   -v           mostra o plano de cada personagem
 *   --telas=arq  grava o contexto completo de cada tela em arq (JSON), para comparar duas versões
 * Não entra no module.zip. Serve de rede de segurança para refatorar o wizard: o retrato não pode mudar.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raizModulo = path.resolve(aqui, "..");
const args = process.argv.slice(2);
const raizSistema = path.resolve(args.find((a) => a.startsWith("--sistema="))?.slice(10) ?? path.join(raizModulo, "../Tormenta20"));
const ATUALIZAR = args.includes("--atualizar");
const VERBOSO = args.includes("-v");
const ARQ_TELAS = args.find((a) => a.startsWith("--telas="))?.slice(8);
const contextos = {};

/** Contexto de tela em JSON estável: documentos viram uuid, funções e ciclos somem. */
function serializar(valor) {
	const vistos = new WeakSet();
	return JSON.parse(JSON.stringify(valor, (k, v) => {
		if (typeof v === "function") return undefined;
		if (v && typeof v === "object") {
			if (v.uuid && (v.documentName || v.system)) return `doc:${v.uuid}`;
			if (vistos.has(v)) return "[ciclo]";
			vistos.add(v);
			if (v instanceof Map) return Object.fromEntries(v);
			if (v instanceof Set) return [...v];
		}
		return v;
	}));
}
const MODULE_ID = "t20-construtor-ficha";
const SUPLEMENTO_ID = "suplementos-de-arton";

/* ==================== Foundry simulado (só o que o construtor usa) ==================== */

const getProperty = (o, k) => String(k).split(".").reduce((x, p) => x?.[p], o);
const setProperty = (o, k, v) => {
	const partes = String(k).split(".");
	const ult = partes.pop();
	const alvo = partes.reduce((x, p) => (x[p] ??= {}), o);
	alvo[ult] = v;
	return true;
};
const ehObjeto = (x) => x && typeof x === "object" && !Array.isArray(x);
function mergeObject(alvo, origem, { inplace = true } = {}) {
	const out = inplace ? alvo : structuredClone(alvo);
	for (const [k, v] of Object.entries(origem ?? {})) {
		if (ehObjeto(v) && ehObjeto(out[k])) out[k] = mergeObject(out[k], v, { inplace: true });
		else out[k] = structuredClone(v);
	}
	return out;
}
/** CONFIG que cria sozinho o que for acessado (o config do sistema mexe em várias partes do Foundry ao carregar). */
const automatico = () => new Proxy(function () {}, {
	get(t, k) {
		if (k === "push") return () => 0;
		if (k === Symbol.toPrimitive) return () => "";
		if (!(k in t)) t[k] = automatico();
		return t[k];
	},
	set(t, k, v) { t[k] = v; return true; },
	apply() { return automatico(); }
});

class ApplicationV2 {
	constructor(options = {}) { this.options = options; this.rendered = false; }
	render() { return this; }
	close() { return this; }
}
globalThis.foundry = {
	utils: {
		getProperty, setProperty, mergeObject,
		deepClone: (x) => structuredClone(x),
		debounce: (fn) => fn,
		escapeHTML: (t) => t
	},
	data: { fields: {} },
	applications: {
		api: { ApplicationV2, HandlebarsApplicationMixin: (B) => B, DialogV2: { confirm: async () => true } },
		ux: { TextEditor: { implementation: { enrichHTML: async (h) => h } } },
		handlebars: { loadTemplates: async () => {} },
		instances: new Map()
	}
};
globalThis.CONFIG = automatico();
globalThis.Hooks = { once() {}, on() {} };
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.fromUuid = async () => null;

// traduções do sistema (lang/pt-BR.json, aninhado: "T20.SkillAcro" → T20 → SkillAcro)
const traducoes = JSON.parse(fs.readFileSync(path.join(raizSistema, "lang/pt-BR.json"), "utf8"));
const localize = (k) => {
	const v = String(k).split(".").reduce((x, p) => x?.[p], traducoes);
	return typeof v === "string" ? v : k;
};

// configurações do mundo (padrões de main.js), trocadas por cenário
const PADROES = {
	abrirAoCriar: true, modoPontos: true, modoRolagem: true, modoFixo: true, atributosVariados: false,
	atributosClassicaEmOrdem: false, complicacoes: false, idadesVariadas: false, origemDupla: false,
	beneficiosOrigemDupla: 1, suplementos: false, subirNivel: true
};
let configuracoes = { ...PADROES };

// compêndios do sistema lidos do disco (documentos com pasta, como o Foundry entrega)
function lerPackSistema(nome, tipoDoc = "Item") {
	const docs = [];
	const pastas = new Map();
	const andar = (d) => {
		for (const f of fs.readdirSync(d, { withFileTypes: true })) {
			const p = path.join(d, f.name);
			if (f.isDirectory()) andar(p);
			else if (f.name.endsWith(".json")) {
				const x = JSON.parse(fs.readFileSync(p, "utf8"));
				if (f.name.startsWith("Folder_")) pastas.set(x._id, { name: x.name, folder: x.folder ?? null });
				else if (x._id) docs.push({ ...x, id: x._id, uuid: `Compendium.tormenta20.${nome}.${tipoDoc}.${x._id}`, effects: x.effects ?? [] });
			}
		}
	};
	andar(path.join(raizSistema, "src/packs", nome));
	return pacote(`tormenta20.${nome}`, { packageName: "tormenta20", name: nome, label: nome }, docs, pastas);
}
function pacote(id, metadata, docs, pastas) {
	return { collection: id, metadata: { ...metadata, id }, documentName: "Item", folders: pastas, getDocuments: async () => docs, index: docs };
}
const packs = new Map();
for (const n of ["racas", "classes", "poderes", "magias", "equipamentos", "parceiros"]) packs.set(`tormenta20.${n}`, lerPackSistema(n));
packs.set("tormenta20.efeitos", lerPackSistema("efeitos", "ActiveEffect"));

// Suplementos de Arton (cache de ferramentas/extrair-suplemento.mjs), por compêndio
const caminhoSup = path.join(aqui, ".cache/suplemento.json");
const sup = fs.existsSync(caminhoSup) ? JSON.parse(fs.readFileSync(caminhoSup, "utf8")) : null;
if (sup) {
	const porPack = new Map();
	for (const i of sup.itens) {
		if (!porPack.has(i.pack)) porPack.set(i.pack, { label: i.rotuloPack, docs: [] });
		porPack.get(i.pack).docs.push({ ...i, id: i._id, effects: i.effects ?? [] });
	}
	for (const [nome, { label, docs }] of porPack) {
		const pastas = new Map(sup.pastas.filter((f) => f.pack === nome).map((f) => [f._id, { name: f.name, folder: f.folder ?? null }]));
		packs.set(`${SUPLEMENTO_ID}.${nome}`, pacote(`${SUPLEMENTO_ID}.${nome}`, { packageName: SUPLEMENTO_ID, name: nome, label }, docs, pastas));
	}
}
packs.filter = (fn) => [...packs.values()].filter(fn);

globalThis.game = {
	i18n: { localize, format: (k) => localize(k) },
	settings: { get: (modulo, chave) => (modulo === MODULE_ID ? configuracoes[chave] : false) },
	modules: { get: (id) => (id === SUPLEMENTO_ID ? { active: !!sup, version: sup?.versao ?? "" } : { id }) },
	user: { isGM: false, can: () => true },
	packs,
	items: { fromCompendium: (d) => structuredClone({ name: d.name, type: d.type, img: d.img, system: d.system, effects: d.effects ?? [] }) },
	system: { id: "tormenta20" }
};
// arquivos de data/ do módulo
globalThis.fetch = async (url) => {
	const m = /^modules\/[^/]+\/data\/(.+)$/.exec(String(url));
	const arquivo = m && path.join(raizModulo, "data", m[1]);
	if (!arquivo || !fs.existsSync(arquivo)) return { ok: false, json: async () => ({}) };
	return { ok: true, json: async () => JSON.parse(fs.readFileSync(arquivo, "utf8")) };
};

// config do sistema (CONFIG.T20: perícias, escolas, tipos de ação…) com o CONFIG automático
const { T20 } = await import(path.join(raizSistema, "module/config/T20.js"));
globalThis.CONFIG.T20 = T20;

/* ==================== Construtor ==================== */

const dadosMod = await import("../scripts/dados.js");
const { poder } = dadosMod;
const { aplicarNaFicha } = await import("../scripts/aplicar.js");
const { ConstrutorFicha } = await import("../scripts/wizard.js");
const { ModeloConstrutor } = await import("../scripts/construtor/modelo.js");

let falhas = 0;
const conferir = (cond, msg) => {
	if (!cond) {
		falhas++;
		console.log(`  ✗ ${msg}`);
	}
	return cond;
};

/** Carrega os dados com as configurações do cenário (o cache do módulo é por configuração). */
async function dadosCom(config) {
	configuracoes = { ...PADROES, ...config };
	dadosMod.invalidarDados();
	return dadosMod.carregarDados();
}

const ator = (nome) => ({
	id: `ator${nome.replace(/\W/g, "")}`, name: nome, type: "character",
	items: [], system: {}, flags: {}, prototypeToken: { name: nome },
	getFlag: () => undefined, setFlag: async () => {}, unsetFlag: async () => {}, isOwner: true
});

/* ---------- Personagens de exemplo ---------- */

/** Busca um documento pelo nome (falha alto se o nome não existir: o cenário ficou desatualizado). */
function porNome(lista, nome, tipo) {
	const d = lista.find((x) => x.name === nome);
	if (!d) throw new Error(`${tipo} "${nome}" não encontrado`);
	return d;
}

/** Os n primeiros por nome (determinístico). */
const primeiros = (lista, n) => [...lista].sort((a, b) => String(a.name ?? a).localeCompare(String(b.name ?? b), "pt-BR")).slice(0, n);
/** Magias que o wizard oferece para a classe (respeita tipo, círculo e escolas escolhidas). */
const magiasDe = (wiz, n) => primeiros(wiz.magiasDisponiveis(), n).map((m) => m.uuid);
/** Perícias da lista da classe ainda não treinadas (sem o "oficio" genérico). */
function periciasDaClasse(wiz, n) {
	const r = wiz.regrasClasse;
	const ja = wiz.periciasTreinadas();
	return r.opcoes.filter((k) => k !== "oficio" && !ja.has(k) && !r.fixas.includes(k)).sort().slice(0, n);
}
/** Perícias extras por Inteligência (qualquer uma ainda não treinada); sem n, a quantidade do Int final. */
function periciasPorInt(wiz, n = Math.max(0, wiz.atributoFinal("int"))) {
	const ja = wiz.periciasTreinadas();
	return Object.keys(CONFIG.T20.pericias).filter((k) => !ja.has(k) && !["ofic", "oficio"].includes(k)).sort().slice(0, n);
}
const concedidos = (d, deus, n) => d.divindades.find((x) => x.nome === deus).poderes.slice(0, n);
const arma = (d, prof) => primeiros(d.armas.filter((a) => a.system.proficiencia === prof), 1)[0].name;
const melhoriaDeArma = (d) => primeiros(d.melhorias.filter((m) => [...(m.system.upgrade.itemType ?? [])].includes("weapon")), 1)[0].uuid;
const poderGeral = (d, grupo) => primeiros(d.poderes.filter((p) => p.system?.tipo === "geral" && p.system?.subtipo === grupo && !/pr[ée]-?requisito/i.test(p.system?.description?.value ?? "")), 1)[0].name;
/** A n-ésima magia de 1º círculo do tipo, por nome (n > 0 evita coincidir com as primeiras que a classe aprende). */
const magiaDoTipo = (d, tipo, n = 0) => primeiros(d.magias.filter((m) => Number(m.system.circulo) === 1 && m.system.tipo === tipo), n + 1)[n].uuid;
/** Origem com os 2 primeiros benefícios de perícia (sem itens a escolher). */
const origem = (nome, pericias) => ({ principal: { nome, beneficios: pericias.map((k) => `pericia:${k}`), grupos: {}, itens: {} } });

/**
 * Personagens de exemplo: estado(d) preenche as escolhas diretas; depois(d, wiz) as que dependem do que
 * o wizard calcula (magias disponíveis, perícias da classe, Inteligência…).
 */
const CENARIOS = [
	{
		nome: "Humano guerreiro (Versátil, origem, arma marcial)",
		config: {},
		estado: (d) => ({
			nome: "Valen",
			raca: porNome(d.racas, "Humano", "raça").uuid,
			racaAtributos: ["for", "con", "des"],
			racaEscolhas: { versatil: { pericias: ["atle", "inti"], poderes: [] } },
			atrModo: "pontos",
			atrPontos: { for: 3, des: 2, con: 2, int: 0, sab: 0, car: -1 },
			classe: porNome(d.classes, "Guerreiro", "classe").uuid,
			periciasOu: ["luta"],
			origens: origem("Acólito", ["cura", "reli"]),
			devoto: false,
			equip: { arma: arma(d, "simples"), armaMarcial: arma(d, "marcial"), armadura: "" },
			dinheiro: 12
		}),
		depois: (d, wiz) => ({ periciasClasse: periciasDaClasse(wiz, 2) })
	},
	{
		nome: "Anão clérigo de Khalmyr (devoção, magias divinas)",
		config: {},
		estado: (d) => ({
			nome: "Borin",
			raca: porNome(d.racas, "Anão", "raça").uuid,
			atrModo: "pontos",
			atrPontos: { for: 1, des: 0, con: 2, int: 0, sab: 4, car: 0 },
			classe: porNome(d.classes, "Clérigo", "classe").uuid,
			origens: origem("Acólito", ["cura", "vont"]),
			devoto: true,
			divindade: "Khalmyr",
			poderesConcedidos: concedidos(d, "Khalmyr", 2),
			equip: { arma: arma(d, "simples"), armaMarcial: "", armadura: "" },
			dinheiro: 9
		}),
		depois: (d, wiz) => ({ magias: magiasDe(wiz, 3), periciasClasse: periciasDaClasse(wiz, 2) })
	},
	{
		nome: "Elfo arcanista Mago (Caminho, perícias por Inteligência)",
		config: {},
		estado: (d) => ({
			nome: "Lyra",
			raca: porNome(d.racas, "Elfo", "raça").uuid,
			atrModo: "pontos",
			atrPontos: { for: -1, des: 1, con: 1, int: 4, sab: 1, car: 0 },
			classe: porNome(d.classes, "Arcanista", "classe").uuid,
			escolhasClasse: { caminho: "Caminho do Arcanista: Mago" },
			origens: origem("Acólito", ["cura", "reli"]),
			devoto: false,
			equip: { arma: arma(d, "simples"), armaMarcial: "", armadura: "" },
			dinheiro: 14
		}),
		depois: (d, wiz) => {
			const periciasClasse = periciasDaClasse(wiz, 2);
			wiz.estado.periciasClasse = periciasClasse;
			return { magias: magiasDe(wiz, 4), periciasClasse, periciasInt: periciasPorInt(wiz) };
		}
	},
	{
		nome: "Qareen feiticeira Linhagem Rubra (sub-escolhas, escolhas raciais)",
		config: {},
		estado: (d) => ({
			nome: "Zafira",
			raca: porNome(d.racas, "Qareen", "raça").uuid,
			// a magia racial precisa ser outra que não as que a classe ensina (repetida, fica só a da classe)
			racaEscolhas: { resistenciaElemental: "fogo", tatuagemMistica: [magiaDoTipo(d, "arc", 10)] },
			atrModo: "pontos",
			atrPontos: { for: 0, des: 2, con: 1, int: 0, sab: 0, car: 4 },
			classe: porNome(d.classes, "Arcanista", "classe").uuid,
			escolhasClasse: { caminho: "Caminho do Arcanista: Feiticeiro", linhagem: "Linhagem Rubra Básica" },
			classePoderEscolhas: { linhagemRubra: { pericias: [], poderes: [poderGeral(d, "Tormenta")] } },
			origens: origem("Acólito", ["cura", "reli"]),
			devoto: false,
			equip: { arma: arma(d, "simples"), armaMarcial: "", armadura: "" },
			dinheiro: 7
		}),
		depois: (d, wiz) => {
			const periciasClasse = periciasDaClasse(wiz, 2);
			wiz.estado.periciasClasse = periciasClasse;
			return { magias: magiasDe(wiz, 3), periciasClasse, periciasInt: periciasPorInt(wiz) };
		}
	},
	{
		nome: "Goblin bardo (escolas de magia)",
		config: {},
		estado: (d) => ({
			nome: "Pip",
			raca: porNome(d.racas, "Goblin", "raça").uuid,
			atrModo: "pontos",
			atrPontos: { for: -1, des: 2, con: 1, int: 1, sab: 0, car: 3 },
			classe: porNome(d.classes, "Bardo", "classe").uuid,
			magiasEscolas: ["enc", "ilu", "adv"],
			origens: origem("Acólito", ["cura", "reli"]),
			devoto: false,
			equip: { arma: arma(d, "simples"), armaMarcial: arma(d, "marcial"), armadura: "" },
			dinheiro: 15
		}),
		depois: (d, wiz) => {
			const periciasClasse = periciasDaClasse(wiz, 6);
			wiz.estado.periciasClasse = periciasClasse;
			return { magias: magiasDe(wiz, 2), periciasClasse, periciasInt: periciasPorInt(wiz) };
		}
	},
	{
		nome: "Golem inventor (sem origem, Protótipo)",
		config: {},
		estado: (d) => ({
			nome: "Engrenagem",
			raca: porNome(d.racas, "Golem", "raça").uuid,
			racaEscolhas: { fonteElemental: "fogo", propositoCriacao: { pericias: [], poderes: [poderGeral(d, "Destino")] } },
			atrModo: "pontos",
			atrPontos: { for: 2, des: 0, con: 1, int: 3, sab: 0, car: -1 },
			classe: porNome(d.classes, "Inventor", "classe").uuid,
			classePoderEscolhas: { prototipo: { modo: "superior", item: arma(d, "simples"), melhoria: melhoriaDeArma(d), alquimicos: {} } },
			devoto: false,
			equip: { arma: arma(d, "simples"), armaMarcial: "", armadura: "" },
			dinheiro: 11
		}),
		depois: (d, wiz) => {
			const periciasClasse = periciasDaClasse(wiz, 4);
			wiz.estado.periciasClasse = periciasClasse;
			return { periciasOu: [wiz.regrasClasse.ou?.[0]?.[0] ?? ""].filter(Boolean), periciasClasse, periciasInt: periciasPorInt(wiz) };
		}
	},
	{
		nome: "Humano cruzado (Dragão Brasil: Presente dos Deuses, devoção restrita)",
		config: {},
		estado: (d) => ({
			nome: "Aldric",
			raca: porNome(d.racas, "Humano", "raça").uuid,
			racaAtributos: ["for", "sab", "con"],
			racaEscolhas: { versatil: { pericias: ["atle", "inti"], poderes: [] } },
			atrModo: "pontos",
			atrPontos: { for: 3, des: 0, con: 2, int: 0, sab: 2, car: 0 },
			classe: porNome(d.classes, "Cruzado", "classe").uuid,
			periciasOu: ["luta"],
			classePoderEscolhas: { presenteDeuses: { modo: "superior", item: arma(d, "marcial"), melhoria: melhoriaDeArma(d), alquimicos: {} } },
			origens: origem("Acólito", ["cura", "vont"]),
			devoto: true,
			divindade: "Khalmyr",
			poderesConcedidos: concedidos(d, "Khalmyr", 2),
			equip: { arma: arma(d, "simples"), armaMarcial: arma(d, "marcial"), armadura: "" },
			dinheiro: 10
		}),
		depois: (d, wiz) => ({ magias: magiasDe(wiz, 3), periciasClasse: periciasDaClasse(wiz, 2) })
	},
	{
		nome: "Humano ladino velho com complicação (suplemento, Idades Variadas)",
		precisaSuplemento: true,
		config: { suplementos: true, complicacoes: true, idadesVariadas: true },
		estado: (d) => ({
			nome: "Velho Corvo",
			raca: porNome(d.racas, "Humano", "raça").uuid,
			racaAtributos: ["des", "int", "car"],
			racaEscolhas: { versatil: { pericias: ["atle", "inti"], poderes: [] } },
			atrModo: "pontos",
			atrPontos: { for: 0, des: 3, con: 1, int: 2, sab: 1, car: 0 },
			classe: porNome(d.classes, "Ladino", "classe").uuid,
			origens: origem("Acólito", ["cura", "reli"]),
			devoto: false,
			complicacoes: [primeiros(d.complicacoes.filter((c) => !c.classe).map((c) => c.doc), 1)[0].uuid],
			complicacaoPoder: poderGeral(d, "Destino"),
			idade: { faixa: "velho", anos: "70", complicacoes: d.idades.complicacoes.slice(0, 3), poderGeral: "" },
			equip: { arma: arma(d, "simples"), armaMarcial: "", armadura: "" },
			dinheiro: 8
		}),
		depois: (d, wiz) => {
			const periciasClasse = periciasDaClasse(wiz, 8);
			wiz.estado.periciasClasse = periciasClasse;
			wiz.estado.periciasInt = periciasPorInt(wiz);
			const especialista = [...wiz.periciasTreinadas()].sort().slice(0, wiz.qtdEspecialista);
			return { periciasClasse, periciasInt: wiz.estado.periciasInt, classePoderEscolhas: { especialista } };
		}
	},
	{
		nome: "Humano guerreiro de Nova Malpetrim (Atlas: Futura Lenda, poder de classe)",
		precisaSuplemento: true,
		config: { suplementos: true, supOrigensRegionais: true, origemDupla: true },
		estado: (d) => ({
			nome: "Tarik",
			raca: porNome(d.racas, "Humano", "raça").uuid,
			racaAtributos: ["for", "con", "des"],
			racaEscolhas: { versatil: { pericias: ["atle", "inti"], poderes: [] } },
			atrModo: "pontos",
			atrPontos: { for: 3, des: 2, con: 2, int: 0, sab: 0, car: -1 },
			classe: porNome(d.classes, "Guerreiro", "classe").uuid,
			periciasOu: ["luta"],
			origens: {
				principal: { nome: "Acólito", beneficios: ["pericia:cura"], grupos: {}, itens: {} },
				regional: { nome: "Nova Malpetrim", beneficios: ["poder:Futura Lenda"], grupos: {}, itens: {} }
			},
			devoto: false,
			equip: { arma: arma(d, "simples"), armaMarcial: arma(d, "marcial"), armadura: "" },
			dinheiro: 12
		}),
		depois: (d, wiz) => {
			const periciasClasse = periciasDaClasse(wiz, 2);
			wiz.estado.periciasClasse = periciasClasse;
			return { periciasClasse, origens: { regional: { escolhasPoder: { "Futura Lenda": poderDeClasseSemRequisito(wiz).name } } } };
		}
	}
];

/** Primeiro poder da classe (por nome; não geral nem Aumento de Atributo) que a Futura Lenda pode dar sem pré-requisito. */
function poderDeClasseSemRequisito(wiz) {
	const ficha = wiz.fichaProvisoria();
	return wiz.poderesDeClasseEscolhiveis().find((p) => p.system.tipo === "classe" && p.system.subtipo === wiz.classe?.name && !wiz.preRequisito(p, ficha, { classe: true }));
}

/* ---------- Retrato de um personagem ---------- */

/**
 * Cascata de definirCampo: a partir do personagem completo, cada caso muda um campo (ou uma sequência)
 * pela janela, como o jogador faria, e o retrato guarda o que mudou no estado (e nos campos de tela).
 * Cada caso começa do mesmo estado. Um caso que devolve null não se aplica ao personagem.
 */
const outro = (lista, atual) => primeiros(lista.filter((x) => x.uuid !== atual), 1)[0].uuid;
const CASCATA = {
	raca: (d, w) => [["raca", outro(d.racas, w.estado.raca)]],
	racaEscolhas: () => [["racaEscolhas.versatil.pericias", ["acro", "atle"]]],
	classe: (d, w) => [["classe", outro(d.classes, w.estado.classe)]],
	escolhaClasse: (d, w) => {
		const esc = w.escolhasAtivas()[0];
		const op = esc?.opcoes.map((o) => o.poder).find((o) => o !== w.estado.escolhasClasse[esc.id]);
		return op ? [[`escolhasClasse.${esc.id}`, op]] : null;
	},
	escolhaClasseInvalida: () => [["escolhasClasse.inexistente", "x"]],
	magiasEscolas: () => [["magiasEscolas", ["ench"]]],
	periciasFixasManuais: (d, w) => [["periciasFixasManuais", w.estado.periciasClasse.slice(0, 1)]],
	periciasOu: () => [["periciasOu.0", "pont"]],
	origem: () => [["origens.principal.nome", "Artista"]],
	divindade: () => [["divindade", "Azgher"]],
	complicacoes: () => [["complicacoes", []]],
	faixa: (d, w) => [["idade.faixa", w.estado.idade.faixa === "velho" ? "crianca" : "velho"]],
	poderGeralIdade: () => [["idade.poderGeral", "Atlético"], ["idade.poderGeral", ""]],
	itemSuperior: (d, w) => {
		const k = Object.keys(w.estado.classePoderEscolhas).find((k) => w.estado.classePoderEscolhas[k]?.item !== undefined) ?? "teste";
		return [[`classePoderEscolhas.${k}.melhoria`, "m"], [`classePoderEscolhas.${k}.item`, "Outro item"]];
	},
	devoto: () => [["devoto", false]],
	fundamentalista: (d, w) => {
		const deus = d.divindades.find((x) => x.nome === (w.estado.divindade || "Khalmyr"));
		return [["fundamentalista", true], ["poderesConcedidos", deus.poderes.slice(0, w.poderesConcedidosPermitidos() + 1)], ["fundamentalista", false]];
	},
	vendas: (d, w) => [["vendas", [w.estado.equip.arma]], ["equip.arma", arma(d, "simples") === w.estado.equip.arma ? primeiros(d.armas.filter((a) => a.system.proficiencia === "simples"), 2)[1].name : arma(d, "simples")]],
	atrModo: () => [["atrModo", "rolagem"]],
	arranjo: () => [["atrFixo.arranjo", 1]],
	inteligencia: () => [["atrPontos.int", -1]],
	semMudanca: (d, w) => [["nome", w.estado.nome]]
};

/** Folhas que mudaram entre dois objetos (arrays comparados inteiros). */
function diferencas(a, b, base = "", out = {}) {
	const ehObj = (v) => v && typeof v === "object" && !Array.isArray(v);
	if (ehObj(a) && ehObj(b)) {
		for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diferencas(a[k], b[k], base ? `${base}.${k}` : k, out);
	} else if (JSON.stringify(a) !== JSON.stringify(b)) out[base] = b === undefined ? "(removido)" : b;
	return out;
}

function retratarCascata(wiz, dados) {
	const base = structuredClone(wiz.estado);
	const out = {};
	for (const [nome, caso] of Object.entries(CASCATA)) {
		wiz.estado = structuredClone(base);
		const mudancas = caso(dados, wiz);
		if (!mudancas) { out[nome] = null; continue; }
		const tela = () => ({ indice: wiz.indice, dadoSelecionado: wiz.dadoSelecionado, focoDivindade: wiz.focoDivindade });
		Object.assign(wiz, { dadoSelecionado: 0, focoDivindade: "Khalmyr", indice: 2 });
		const antesTela = tela();
		for (const [campo, valor] of mudancas) wiz.definirCampo(campo, structuredClone(valor));
		out[nome] = { mudancas, estado: diferencas(base, wiz.estado), tela: diferencas(antesTela, tela()) };
	}
	wiz.estado = base;
	return out;
}

const nomes = (lista) => (lista ?? []).map((x) => x?.name ?? x?.doc?.name ?? x).filter(Boolean);

async function retratar(cenario) {
	const dados = await dadosCom(cenario.config);
	const wiz = new ConstrutorFicha(ator(cenario.nome));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, cenario.estado(dados));
	if (cenario.depois) wiz.estado = mergeObject(wiz.estado, cenario.depois(dados, wiz));

	const passos = wiz.passos();
	const pendencias = {};
	const telas = {};
	for (const [i, p] of passos.entries()) {
		const id = p.sub ? `${p.id}:${p.sub}` : p.id;
		pendencias[id] = wiz.pendencia(p);
		// cada tela precisa montar sem erro
		wiz.indice = i;
		wiz.estado.alcancado = passos.length;
		try {
			const ctx = await wiz._prepareContext();
			telas[id] = ctx?.passo ? "ok" : "sem passo";
			if (ARQ_TELAS) contextos[`${cenario.nome} | ${id}`] = serializar(ctx);
		} catch (err) {
			telas[id] = `ERRO: ${err.message}`;
		}
	}
	const plano = wiz.plano();

	// a regra sem a janela: o modelo sozinho, com o mesmo estado, dá o mesmo plano e as mesmas pendências
	const modelo = new ModeloConstrutor(wiz.actor);
	Object.assign(modelo, { dados: wiz.dados, estado: structuredClone(wiz.estado), dadosNivel: wiz.dadosNivel, lerPreRequisito: wiz.lerPreRequisito });
	const resumo = (pl) => JSON.stringify({ ...pl, raca: pl.raca?.uuid, classe: pl.classe?.uuid, gruposPoderes: pl.gruposPoderes.map((g) => [g.prefixo, nomes(g.poderes)]),
		magias: nomes(pl.magias), magiasRaciais: nomes(pl.magiasRaciais), magiasPoderesClasse: nomes(pl.magiasPoderesClasse), poderesRaciais: nomes(pl.poderesRaciais), poderes: nomes(pl.poderes) });
	conferir(resumo(modelo.plano()) === resumo(plano), `${cenario.nome}: o modelo sem a janela deu outro plano`);
	conferir(JSON.stringify(modelo.passos().map((p) => modelo.pendencia(p))) === JSON.stringify(passos.map((p) => wiz.pendencia(p))), `${cenario.nome}: o modelo sem a janela deu outras pendências`);

	const cascata = retratarCascata(wiz, dados);

	// gravação na ficha (ator simulado que só guarda os itens criados): nomes das magias, com o prefixo da fonte
	const criados = [];
	const atorFicha = {
		...ator(cenario.nome), system: { detalhes: {}, attributes: {} },
		update: async () => {}, setFlag: async () => {}, unsetFlag: async () => {},
		createEmbeddedDocuments: async (tipo, lista) => { criados.push(...lista); return lista.map((d) => ({ ...d, update: async () => {} })); }
	};
	await aplicarNaFicha(atorFicha, plano, dados);
	const magiasNaFicha = criados.filter((i) => i.type === "magia").map((i) => i.name).sort((a, b) => a.localeCompare(b, "pt-BR"));
	for (const nome of magiasNaFicha) conferir(/^(?:[A-Z]|\d{1,2}) - /.test(nome), `${cenario.nome}: magia sem prefixo na ficha: ${nome}`);

	return {
		passos: passos.map((p) => (p.sub ? `${p.id}:${p.sub}` : p.id)),
		pendencias,
		telas,
		plano: {
			nome: plano.nome,
			raca: plano.raca?.name ?? null,
			classe: plano.classe?.name ?? null,
			atributos: plano.atributos,
			pericias: plano.pericias,
			poderes: plano.gruposPoderes.map((g) => ({ grupo: g.prefixo, poderes: nomes(g.poderes) })).filter((g) => g.poderes.length),
			magias: nomes(plano.magias),
			magiasRaciais: nomes(plano.magiasRaciais),
			magiasPoderesClasse: nomes(plano.magiasPoderesClasse),
			itens: (plano.itens ?? []).map((i) => `${i.nome}${i.qtd > 1 ? ` ×${i.qtd}` : ""}${i.melhoriaNome ? ` (${i.melhoriaNome})` : ""}`),
			conjuracao: plano.conjuracao ?? null,
			escolasMagia: plano.escolasMagia ?? null,
			origem: plano.origem,
			divindade: plano.divindade,
			idade: plano.idade ?? null,
			niveisExtras: plano.niveisExtras ?? 0,
			dinheiro: plano.dinheiro,
			escolhasRaciais: plano.escolhasRaciais ?? null,
			escolhasClasse: plano.escolhasClasse ?? null
		},
		magiasNaFicha,
		cascata
	};
}

/* ---------- Comparação com o retrato salvo ---------- */

const caminhoRetrato = path.join(aqui, "retratos/construtor.json");
const salvo = fs.existsSync(caminhoRetrato) ? JSON.parse(fs.readFileSync(caminhoRetrato, "utf8")) : {};
const atual = {};
// todo data-action dos templates do construtor tem uma ação registrada (as ações vêm de vários arquivos)
{
	const acoes = ConstrutorFicha.DEFAULT_OPTIONS.actions;
	const tpl = path.join(raizModulo, "templates");
	const arquivos = ["wizard.hbs", ...fs.readdirSync(path.join(tpl, "passos")).map((f) => `passos/${f}`),
		...["poder", "abrir", "aprimoramentos", "escolha-racial", "poder-escolha", "venda", "poder-selecionavel"].map((f) => `partes/${f}.hbs`)];
	const usadas = new Set(arquivos.flatMap((f) => [...fs.readFileSync(path.join(tpl, f), "utf8").matchAll(/data-action="([^"]+)"/g)].map((m) => m[1])));
	for (const a of usadas) conferir(typeof acoes[a] === "function", `ação "${a}" usada nos templates não está registrada`);
	for (const a of Object.keys(acoes)) conferir(usadas.has(a), `ação "${a}" registrada mas não usada nos templates`);
}

for (const c of CENARIOS) {
	if (c.precisaSuplemento && !sup) {
		console.log(`${c.nome}: pulado (sem o cache do Suplementos de Arton; rode ferramentas/extrair-suplemento.mjs)`);
		if (salvo[c.nome]) atual[c.nome] = salvo[c.nome];
		continue;
	}
	let r;
	try {
		r = await retratar(c);
	} catch (err) {
		conferir(false, `${c.nome}: ${err.stack}`);
		continue;
	}
	atual[c.nome] = r;
	const erros = Object.entries(r.telas).filter(([, v]) => v !== "ok");
	erros.forEach(([id, v]) => conferir(false, `${c.nome}: tela ${id}: ${v}`));
	const pend = Object.entries(r.pendencias).filter(([, v]) => v);
	console.log(`${c.nome}: ${r.passos.length} passos, ${Object.keys(r.telas).length - erros.length} telas ok${pend.length ? `, pendências: ${pend.map(([id, v]) => `${id} (${v})`).join("; ")}` : ", sem pendências"}`);
	if (VERBOSO) console.log(JSON.stringify(r.plano, null, 2));
	if (!ATUALIZAR) {
		if (!salvo[c.nome]) conferir(false, `${c.nome}: sem retrato salvo (rode com --atualizar)`);
		else if (JSON.stringify(salvo[c.nome]) !== JSON.stringify(r)) {
			const diff = Object.keys(r).filter((k) => JSON.stringify(salvo[c.nome][k]) !== JSON.stringify(r[k]));
			for (const k of diff) {
				if (k === "plano") {
					for (const pk of Object.keys(r.plano)) {
						if (JSON.stringify(salvo[c.nome].plano?.[pk]) !== JSON.stringify(r.plano[pk])) {
							conferir(false, `${c.nome}: plano.${pk} mudou\n      antes: ${JSON.stringify(salvo[c.nome].plano?.[pk])}\n      agora: ${JSON.stringify(r.plano[pk])}`);
						}
					}
				} else conferir(false, `${c.nome}: ${k} mudou\n      antes: ${JSON.stringify(salvo[c.nome][k])}\n      agora: ${JSON.stringify(r[k])}`);
			}
		}
	}
}
/* ---------- Objetivos heroicos (regra opcional): passo opcional, poder "OH - " e automação ---------- */
{
	const { OBJETIVOS, poderObjetivo, nomesPericiasDoSistema } = await import("../scripts/objetivos.js");
	const c = CENARIOS[0];
	// regra desligada: o passo não aparece
	{
		const dados = await dadosCom(c.config);
		const wiz = new ConstrutorFicha(ator("Sem objetivo"));
		await wiz._prepareContext();
		conferir(!wiz.passos().some((p) => p.id === "objetivo"), "Objetivo heroico: com a regra desligada, o passo não deveria aparecer");
	}
	const dados = await dadosCom({ ...c.config, objetivosHeroicos: true });
	const wiz = new ConstrutorFicha(ator("Objetivo"));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, c.estado(dados));
	wiz.estado = mergeObject(wiz.estado, c.depois(dados, wiz));
	const ids = wiz.passos().map((p) => p.id);
	const i = ids.indexOf("objetivo");
	conferir(i > 0 && ids[i + 1] === "equipamento", `Objetivo heroico: o passo deveria vir antes de Equipamento (${ids.join(", ")})`);
	const passoObj = wiz.passos()[i];
	const doGrupo = () => wiz.plano().gruposPoderes.find((g) => g.prefixo === "OH")?.poderes ?? [];
	conferir(wiz.pendencia(passoObj) === null && !doGrupo().length, "Objetivo heroico: sem objetivo escolhido, sem pendência e nada na ficha (é opcional)");

	// a tela monta, com os sete tipos
	wiz.indice = i;
	wiz.estado.alcancado = wiz.passos().length;
	const ctx = await wiz._prepareContext();
	conferir(!!ctx?.passo && (await wiz.ctxObjetivo()).cards.length === 7, "Objetivo heroico: a tela deveria montar e listar os 7 tipos");

	// escolher pelo botão: pede o texto; com o texto, sem pendência
	ConstrutorFicha.DEFAULT_OPTIONS.actions.escolherObjetivo.call(wiz, null, { dataset: { valor: "salvacao" } });
	conferir(wiz.estado.objetivo.tipo === "salvacao", "Objetivo heroico: o botão não escolheu o tipo");
	conferir(/Descreva/.test(wiz.pendencia(passoObj) ?? ""), `Objetivo heroico: sem o texto, deveria pedir a descrição (${wiz.pendencia(passoObj)})`);
	const tela = await wiz.ctxObjetivo();
	conferir(tela.info?.escolhido && tela.info.semDetalhe, "Objetivo heroico: o painel deveria mostrar o campo de texto do objetivo escolhido");
	wiz.definirCampo("objetivo.detalhe", "Libertar meu irmão da Fortaleza <Hardof>");
	conferir(wiz.pendencia(passoObj) === null, `Objetivo heroico: com o texto, sem pendência (${wiz.pendencia(passoObj)})`);

	// gravação: o poder "OH - " com o texto (escapado), depois dos poderes de classe, e o efeito de cena
	const criados = [];
	const atorFicha = {
		...ator("Objetivo"), system: { detalhes: {}, attributes: {} },
		update: async () => {}, setFlag: async () => {}, unsetFlag: async () => {},
		createEmbeddedDocuments: async (tipo, lista) => { criados.push(...lista); return lista.map((d) => ({ ...d, update: async () => {} })); }
	};
	await aplicarNaFicha(atorFicha, wiz.plano(), dados);
	const oh = criados.find((x) => x.name?.startsWith("OH - "));
	conferir(oh?.name === "OH - Objetivo Heroico: Salvação", `Objetivo heroico: nome na ficha (${oh?.name})`);
	conferir(oh?.system?.description?.value?.includes("Fortaleza &lt;Hardof&gt;"), "Objetivo heroico: o texto do jogador (escapado) deveria estar na descrição");
	const menorNivel = Math.min(...criados.filter((x) => /^\d{1,2} - /.test(x.name ?? "")).map((x) => x.sort ?? 0));
	const maiorOutros = Math.max(...criados.filter((x) => /^[A-Z] - /.test(x.name ?? "") && x.type === "poder").map((x) => x.sort ?? 0));
	conferir(oh?.sort < menorNivel && oh?.sort > maiorOutros, `Objetivo heroico: o poder deveria vir depois dos outros grupos e antes dos de nível (${maiorOutros} < ${oh?.sort} < ${menorNivel})`);
	const ef = oh?.effects?.[0];
	conferir(ef && !ef.transfer && !ef.system.onuse && ef.duration?.expiry === "sceneEnd"
		&& ef.system.changes.some((ch) => ch.key === "system.attributes.defesa.bonus" && ch.value === 2), "Objetivo heroico: Salvação deveria ter um efeito aplicável de +2 na Defesa até o fim da cena");

	// automação de cada tipo
	const pericias = nomesPericiasDoSistema();
	conferir(pericias.int.includes("Misticismo") && pericias.car.includes("Diplomacia") && pericias.resistencias.join() === "Fortitude,Reflexos,Vontade",
		`Objetivo heroico: nomes das perícias do sistema (${JSON.stringify(pericias)})`);
	const auto = Object.fromEntries(OBJETIVOS.map((o) => [o.id, poderObjetivo(o.id, "x", pericias)]));
	const aoUsar = (p) => p.effects.filter((e) => e.system.onuse);
	conferir(auto.desafio.system.rolls[0]?.parts[0]?.join() === "2d4,curatpm," && !auto.desafio.effects.length, "Objetivo heroico: Desafio rola 2d4 PM temporários");
	for (const [id, nomes] of [["descoberta", pericias.int], ["lideranca", pericias.car]]) {
		const [skill, ability] = aoUsar(auto[id]);
		conferir(skill?.system.abilityUse.types.join() === "skill" && skill.system.abilityUse.names.join() === nomes.join() && skill.system.changes[0].key === "roll"
			&& ability?.system.abilityUse.types.join() === "ability" && !ability.system.abilityUse.names.length, `Objetivo heroico: ${id} deveria ter +2 em perícias e testes do atributo`);
	}
	const [obra] = aoUsar(auto.obra);
	conferir(obra?.system.abilityUse.names.join() === "Fortitude,Reflexos,Vontade" && auto.obra.system.rolls[0]?.parts[0][0] === "1d4", "Objetivo heroico: Obra dá +2 em resistências e rola 1d4 PM temporários");
	const [riqueza] = aoUsar(auto.riqueza);
	conferir(riqueza?.system.abilityUse.custo === -1 && riqueza.system.abilityUse.types.join() === "power,spell", "Objetivo heroico: Riqueza reduz –1 PM ao usar poderes e magias");
	const [vinganca] = aoUsar(auto.vinganca);
	conferir(vinganca?.system.abilityUse.types.join() === "attack" && vinganca.system.changes[0].key === "dano" && vinganca.system.changes[0].value === 5, "Objetivo heroico: Vingança dá +5 no dano ao atacar");
	conferir(OBJETIVOS.every((o) => auto[o.id].effects.every((e) => !e.system.onuse || (e.disabled && !e.transfer))), "Objetivo heroico: efeitos ao usar ficam desativados e não transferidos (o jogador marca no teste)");

	// desistir: nada vai para a ficha
	ConstrutorFicha.DEFAULT_OPTIONS.actions.escolherObjetivo.call(wiz, null, { dataset: { valor: "salvacao" } });
	conferir(wiz.estado.objetivo.tipo === "" && !doGrupo().length && wiz.pendencia(passoObj) === null, "Objetivo heroico: desistir tira o poder e a pendência");
	console.log("  ✓ Objetivo heroico: passo opcional, poder “OH - ” com o texto do jogador e a automação dos sete tipos");
}

/* ---------- Futura Lenda (Atlas de Arton): o benefício manda escolher um poder de classe ---------- */
if (sup) {
	const c = CENARIOS.find((x) => x.nome.includes("Futura Lenda"));
	const dados = await dadosCom(c.config);
	const wiz = new ConstrutorFicha(ator("Futura Lenda"));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, c.estado(dados));
	wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
	const iRegional = wiz.passos().findIndex((p) => p.id === "origem" && p.sub === "regional");
	const regional = wiz.passos()[iRegional];
	const campo = "origens.regional.escolhasPoder.Futura Lenda";
	const doPlano = () => wiz.plano().gruposPoderes.flatMap((g) => g.poderes.map((p) => `${g.prefixo} - ${p.name}`));

	// o cartão do benefício marcado tem o botão que abre o slideout
	wiz.indice = iRegional;
	wiz.estado.alcancado = wiz.passos().length;
	const ctx = await wiz._prepareContext();
	const card = ctx.passo?.info?.beneficios?.find((b) => b.id === "poder:Futura Lenda") ?? (await wiz.ctxOrigem("regional")).info.beneficios.find((b) => b.id === "poder:Futura Lenda");
	conferir(card?.grupo?.lista === "poderClasse" && card.grupo.campo === campo, `Futura Lenda: o benefício marcado não abre o slideout de poder de classe (${JSON.stringify(card?.grupo)})`);
	conferir(/Futura Lenda: escolha o poder \(de classe ou geral\)/.test(wiz.pendencia(regional) ?? ""), `Futura Lenda: sem escolha, a pendência deveria pedir o poder (${wiz.pendencia(regional)})`);

	// a lista: poderes de Guerreiro, os seis Aumentos de Atributo e os poderes gerais (o que a subida de nível
	// ofereceria), sem os de pré-requisito não atendido (ex.: nível mínimo)
	wiz.slideout = { campo, lista: "poderClasse", titulo: "x", foco: "", filtro: "" };
	const opcoes = wiz.opcoesSlideout("poderClasse");
	const tipoDe = (o) => { const p = poder(dados, o.valor); return p?.system.tipo === "geral" ? "geral" : /^Aumento de Atributo \(/.test(p?.name) ? "aumento" : p?.system.subtipo; };
	conferir(opcoes.length > 0 && opcoes.every((o) => ["Guerreiro", "aumento", "geral"].includes(tipoDe(o))), `Futura Lenda: a lista deveria ter só poderes de Guerreiro, Aumentos de Atributo e gerais (${opcoes.filter((o) => !["Guerreiro", "aumento", "geral"].includes(tipoDe(o))).map((o) => o.valor).join(", ")})`);
	conferir(opcoes.filter((o) => tipoDe(o) === "aumento").length === 6, "Futura Lenda: sem a homebrew, os seis Aumentos de Atributo deveriam estar na lista");
	conferir(opcoes.some((o) => tipoDe(o) === "geral") && opcoes.some((o) => tipoDe(o) === "Guerreiro"), "Futura Lenda: a lista deveria ter poderes de Guerreiro e poderes gerais");
	conferir(opcoes.find((o) => tipoDe(o) === "aumento")?.grupo === "Aumento de Atributo" && opcoes.find((o) => tipoDe(o) === "Guerreiro")?.grupo === "Poderes de Guerreiro", "Futura Lenda: Aumentos e poderes de classe ficam em grupos próprios no slideout");
	const so = await wiz.ctxSlideout();
	const ficha = wiz.fichaProvisoria();
	const comRequisito = opcoes.map((o) => poder(dados, o.valor)).find((p) => { const r = wiz.preRequisito(p, ficha, { classe: true }); return r && !r.ok; });
	conferir(comRequisito && so.indisponiveis > 0 && !so.cards.some((x) => x.valor === comRequisito.name), `Futura Lenda: poder com pré-requisito não atendido deveria sumir da lista (${comRequisito?.name})`);
	console.log(`  ✓ Futura Lenda: ${opcoes.length} poderes (classe, Aumentos de Atributo e gerais), ${so.indisponiveis} escondidos por pré-requisito`);
	// com a homebrew do Aumento por patamar, os Aumentos saem da lista
	{
		const antes = configuracoes.aumentoAtributoPatamar;
		configuracoes.aumentoAtributoPatamar = true;
		conferir(!wiz.opcoesSlideout("poderClasse").some((o) => tipoDe(o) === "aumento"), "Futura Lenda: com a homebrew do Aumento por patamar, sem Aumentos de Atributo na lista");
		configuracoes.aumentoAtributoPatamar = antes;
		console.log("  ✓ Futura Lenda: com a homebrew do Aumento por patamar, os Aumentos de Atributo saem da lista");
	}
	if (VERBOSO) for (const o of opcoes) { const r = wiz.preRequisito(poder(dados, o.valor), ficha, { classe: true }); console.log(`      ${o.valor}: ${r ? (r.ok ? "ok" : r.falhas.join(", ")) : "sem pré-requisito"}`); }

	// escolher pelo slideout: o poder entra na ficha como poder de origem e a pendência some
	const escolhido = poderDeClasseSemRequisito(wiz).name;
	ConstrutorFicha.DEFAULT_OPTIONS.actions.confirmarSlideout.call(wiz, null, { dataset: { valor: escolhido } });
	conferir(wiz.estado.origens.regional.escolhasPoder["Futura Lenda"] === escolhido, "Futura Lenda: confirmar no slideout não gravou o poder");
	conferir(doPlano().includes(`O - ${escolhido}`) && doPlano().includes("O - Futura Lenda"), `Futura Lenda: o plano deveria ter "O - ${escolhido}" (${doPlano().join(", ")})`);
	conferir(wiz.pendencia(regional) === null, `Futura Lenda: com o poder escolhido, sem pendência (${wiz.pendencia(regional)})`);
	conferir(!wiz.poderesDeClasseEscolhiveis().some((p) => p.name !== escolhido && doPlano().includes(`O - ${p.name}`)), "Futura Lenda: a lista não deveria ter poderes que o personagem já recebe");
	console.log(`  ✓ Futura Lenda: ${escolhido} entra na ficha como poder de origem`);

	// poder de pré-requisito não atendido (estado antigo ou editado): pendência
	if (comRequisito) {
		wiz.estado.origens.regional.escolhasPoder["Futura Lenda"] = comRequisito.name;
		conferir(/pré-requisito/.test(wiz.pendencia(regional) ?? ""), `Futura Lenda: ${comRequisito.name} sem o pré-requisito deveria ficar pendente (${wiz.pendencia(regional)})`);
		wiz.estado.origens.regional.escolhasPoder["Futura Lenda"] = escolhido;
	}

	// desmarcar o benefício e trocar de classe limpam a escolha
	const base = structuredClone(wiz.estado);
	ConstrutorFicha.DEFAULT_OPTIONS.actions.alternar.call(wiz, null, { dataset: { campo: "origens.regional.beneficios", valor: "poder:Futura Lenda", limite: "1" } });
	conferir(!wiz.estado.origens.regional.escolhasPoder["Futura Lenda"] && !doPlano().includes(`O - ${escolhido}`), "Futura Lenda: desmarcar o benefício deveria tirar o poder escolhido");
	wiz.estado = structuredClone(base);
	wiz.definirCampo("classe", outro(dados.classes, wiz.estado.classe));
	conferir(!wiz.estado.origens.regional.escolhasPoder["Futura Lenda"], "Futura Lenda: trocar de classe deveria tirar o poder escolhido");
	console.log("  ✓ Futura Lenda: desmarcar o benefício ou trocar de classe limpa o poder");
}

/* ---------- Origem Criação dos Deuses (A Libertação de Valkaria): espírito, RD pela energia e o Escolhido ---------- */
{
	console.log("\nCriação dos Deuses:");
	const c = CENARIOS[0];
	const dados = await dadosCom(c.config);
	const wiz = new ConstrutorFicha(ator("Criacao"));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, c.estado(dados));
	wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
	wiz.estado.origens.principal = { nome: "Criação dos Deuses", beneficios: [], grupos: {}, escolhasPoder: {}, itens: {}, amnPericia: "", amnPoder: "" };
	const passoOrigem = wiz.passos().find((p) => p.id === "origem" && p.sub === "principal");
	conferir(/deus que o criou/.test(wiz.pendencia(passoOrigem) ?? ""), `sem o deus escolhido, a origem fica pendente (${wiz.pendencia(passoOrigem)})`);
	const info = (await wiz.ctxOrigem("principal")).info;
	const lista = info?.mundana?.escolhaPoder?.lista ?? "";
	wiz.slideout = { campo: "origens.principal.amnPoder", lista, titulo: "x", foco: "", filtro: "" };
	const opcoes = wiz.opcoesSlideout(lista).map((o) => o.valor);
	conferir(opcoes.length === 23 && opcoes.includes("Escolhido de Khalmyr"), `a escolha lista os 23 Escolhidos (${opcoes.length})`);
	const comDeus = (nome) => {
		wiz.estado.origens.principal.amnPoder = nome;
		const pl = wiz.plano();
		const nomes = pl.gruposPoderes.flatMap((g) => g.poderes.map((p) => `${g.prefixo} - ${p.name}`));
		const origem = poder(dados, "Criação dos Deuses");
		return { nomes, ajuste: pl.ajustesRaciais?.[origem.uuid] ?? null, origem };
	};
	const k = comDeus("Escolhido de Khalmyr");
	conferir(k.nomes.includes("O - Criação dos Deuses") && k.nomes.includes("O - Escolhido de Khalmyr"), `na ficha: a origem e o Escolhido (${k.nomes.join(", ")})`);
	conferir(wiz.pendencia(passoOrigem) === null, `com o deus escolhido, sem pendência (${wiz.pendencia(passoOrigem)})`);
	conferir(k.ajuste?.resistencia === "trevas" && k.ajuste.valor === 5, `Khalmyr (energia positiva): redução de trevas 5 (${JSON.stringify(k.ajuste)})`);
	conferir(k.origem.effects.some((e) => e.system.changes.some((x) => x.key === "system.detalhes.tipo" && x.value === "esp")), "a origem torna o personagem um espírito");
	const t = comDeus("Escolhido de Tenebra");
	conferir(t.ajuste?.resistencia === "luz", `Tenebra (energia negativa): redução de luz 5 (${JSON.stringify(t.ajuste)})`);
	const n = comDeus("Escolhido de Nimb");
	conferir(n.ajuste?.resistencia === "trevas" && /escolha/.test(n.ajuste.anotacao), `Nimb (as duas energias): trevas, com a nota da escolha (${JSON.stringify(n.ajuste)})`);
	const criados = [];
	const atorCriacao = {
		...ator("CriacaoFicha"), system: { detalhes: {}, attributes: {} },
		update: async () => {}, setFlag: async () => {}, unsetFlag: async () => {},
		createEmbeddedDocuments: async (tipo, lista) => { criados.push(...lista); return lista.map((d) => ({ ...d, update: async () => {} })); }
	};
	await aplicarNaFicha(atorCriacao, wiz.plano(), dados);
	const naFicha = criados.find((i) => /Criação dos Deuses$/.test(i.name));
	const chaves = (naFicha?.effects ?? []).flatMap((e) => (e.system?.changes ?? e.changes ?? []).map((x) => `${x.key}=${x.value}`));
	conferir(chaves.includes("system.detalhes.tipo=esp") && chaves.includes("system.tracos.resistencias.trevas.bonus=5"), `na ficha: espírito e redução de trevas 5 (${chaves.join(", ")})`);
	conferir(criados.some((i) => /Lembrança do plano natal/.test(i.name)), `na ficha: a lembrança do plano natal (${criados.map((i) => i.name).join(", ")})`);
}

/* ---------- Aspirante a Herói (Atlas de Arton, Deheon): +1 num atributo, como Aumento de Atributo ---------- */
if (sup) {
	const c = CENARIOS.find((x) => x.nome.includes("Futura Lenda"));
	const dados = await dadosCom(c.config);
	const wiz = new ConstrutorFicha(ator("Aspirante"));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, c.estado(dados));
	wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
	const aspirante = poder(dados, "Aspirante a herói")?.name;
	conferir(aspirante && dados.origensRegionais.find((o) => o.nome === "Deheon")?.poderes.includes(aspirante), "Aspirante a herói: benefício da origem regional Deheon");
	wiz.estado.origens.regional = { nome: "Deheon", beneficios: [`poder:${aspirante}`], grupos: {}, escolhasPoder: {}, itens: {} };
	const regional = wiz.passos().find((p) => p.id === "origem" && p.sub === "regional");
	const campo = `origens.regional.escolhasPoder.${aspirante}`;
	const doPlano = () => wiz.plano().gruposPoderes.flatMap((g) => g.poderes.map((p) => `${g.prefixo} - ${p.name}`));

	// o benefício marcado tem o campo do atributo; sem escolha, fica pendente
	const card = (await wiz.ctxOrigem("regional")).info.beneficios.find((b) => b.id === `poder:${aspirante}`);
	conferir(card?.grupo?.campo === campo && /^poderes:/.test(card.grupo.lista), `Aspirante a herói: o benefício marcado deveria abrir a escolha do atributo (${JSON.stringify(card?.grupo)})`);
	conferir(/escolha o atributo/.test(wiz.pendencia(regional) ?? ""), `Aspirante a herói: sem atributo, a pendência deveria pedir o atributo (${wiz.pendencia(regional)})`);
	wiz.slideout = { campo, lista: card.grupo.lista, titulo: "x", foco: "", filtro: "" };
	const opcoes = wiz.opcoesSlideout(card.grupo.lista).map((o) => o.valor);
	conferir(opcoes.length === 6 && opcoes.every((n) => /^Aumento de Atributo \(/.test(n)), `Aspirante a herói: a lista deveria ter os seis Aumentos de Atributo (${opcoes.join(", ")})`);

	// Força: "O - Aumento de Atributo (Força)" na ficha, com o +1 no efeito; o resumo mostra o +1
	const forAntes = wiz.atributoExibido("for");
	ConstrutorFicha.DEFAULT_OPTIONS.actions.confirmarSlideout.call(wiz, null, { dataset: { valor: "Aumento de Atributo (Força)" } });
	conferir(doPlano().includes("O - Aumento de Atributo (Força)") && doPlano().includes(`O - ${aspirante}`), `Aspirante a herói: o plano deveria ter "O - Aumento de Atributo (Força)" (${doPlano().join(", ")})`);
	conferir(wiz.pendencia(regional) === null, `Aspirante a herói: com o atributo escolhido, sem pendência (${wiz.pendencia(regional)})`);
	const aumento = poder(dados, "Aumento de Atributo (Força)");
	conferir(aumento.effects.some((e) => (e.system?.changes ?? e.changes ?? []).some((x) => x.key === "system.atributos.for.value" && Number(x.value) === 1)), "Aumento de Atributo (Força): +1 em Força no efeito");
	conferir(wiz.atributoExibido("for") === forAntes + 1 && wiz.plano().atributos.for.base + wiz.plano().atributos.for.racial === wiz.atributoFinal("for"), "Aspirante a herói: +1 no resumo, sem somar de novo nos atributos gravados");

	// Inteligência: a Inteligência da ficha treina mais uma perícia (o passo Perícias fica pendente até escolher)
	const passoPericias = wiz.passos().find((p) => p.id === "pericias");
	const nIntAntes = wiz.qtdPericiasInt;
	wiz.estado.periciasInt = wiz.estado.periciasInt.slice(0, nIntAntes);
	const intAntes = structuredClone(wiz.estado);
	wiz.estado.origens.regional.escolhasPoder[aspirante] = "Aumento de Atributo (Inteligência)";
	conferir(wiz.atributoFinal("int") >= 0, `Aspirante a herói (Inteligência): o cenário deveria ter Inteligência 0 ou mais (${wiz.atributoFinal("int")})`);
	conferir(wiz.qtdPericiasInt === Math.max(0, wiz.atributoFinal("int") + 1), `Aspirante a herói (Inteligência): uma perícia por Inteligência a mais (${nIntAntes} → ${wiz.qtdPericiasInt})`);
	const faltando = wiz.qtdPericiasInt - wiz.estado.periciasInt.length;
	conferir(faltando > 0 && /Inteligência/.test(wiz.pendencia(passoPericias) ?? ""), `Aspirante a herói (Inteligência): o passo Perícias pede a perícia a mais (${wiz.pendencia(passoPericias)})`);
	const cardInt = (await wiz.ctxOrigem("regional")).info.beneficios.find((b) => b.id === `poder:${aspirante}`);
	conferir(/mais uma perícia/.test(cardInt?.detalhe ?? ""), `Aspirante a herói (Inteligência): o cartão avisa da perícia a mais (${cardInt?.detalhe})`);
	const treinadas = wiz.periciasTreinadas();
	const livres = Object.keys(CONFIG.T20.pericias).filter((k) => !treinadas.has(k) && k !== "oficio").slice(0, faltando);
	wiz.estado.periciasInt = [...wiz.estado.periciasInt, ...livres];
	conferir(wiz.pendencia(passoPericias) === null, `Aspirante a herói (Inteligência): escolhida a perícia, sem pendência (${wiz.pendencia(passoPericias)})`);
	conferir(wiz.periciasTreinadas().has(livres[0]), "Aspirante a herói (Inteligência): a perícia escolhida fica treinada");
	// voltar para Força: a perícia a mais sai
	wiz.estado = intAntes;
	console.log("  ✓ Aspirante a herói com Inteligência: uma perícia a mais por Inteligência");

	// trocar de classe não apaga o atributo; desmarcar o benefício apaga
	const base = structuredClone(wiz.estado);
	wiz.definirCampo("classe", outro(dados.classes, wiz.estado.classe));
	conferir(wiz.estado.origens.regional.escolhasPoder[aspirante] === "Aumento de Atributo (Força)", "Aspirante a herói: trocar de classe não deveria tirar o atributo");
	wiz.estado = structuredClone(base);
	ConstrutorFicha.DEFAULT_OPTIONS.actions.alternar.call(wiz, null, { dataset: { campo: "origens.regional.beneficios", valor: `poder:${aspirante}`, limite: "1" } });
	conferir(!wiz.estado.origens.regional.escolhasPoder[aspirante] && !doPlano().includes("O - Aumento de Atributo (Força)"), "Aspirante a herói: desmarcar o benefício deveria tirar o Aumento");
	console.log("  ✓ Aspirante a herói: escolha do atributo, \"O - Aumento de Atributo (Força)\" na ficha, +1 no resumo");
}

/* ---------- Ajustes de usabilidade: perícias, filtro por tipo, Herança, busca regional, devoção ---------- */
{
	console.log("\nAjustes de usabilidade:");
	const A = ConstrutorFicha.DEFAULT_OPTIONS.actions;
	const c = CENARIOS[0]; // Humano guerreiro
	const dados = await dadosCom(c.config);
	const novo = async (estado) => {
		const w = new ConstrutorFicha(ator("Usabilidade"));
		await w._prepareContext();
		w.estado = mergeObject(w.estado, estado);
		w.render = () => {};
		return w;
	};

	// 1. perícias como magias: escolhidas em cards (com remover no painel) e um card só que abre o slideout,
	// onde o jogador marca todas as perícias da seção e confirma de uma vez
	{
		const w = await novo(c.estado(dados));
		w.estado.periciasClasse = [];
		let ctx = await w.ctxPericias();
		const classe = ctx.secoes.find((x) => x.campo === "periciasClasse");
		const n = w.regrasClasse.numero;
		conferir(classe && classe.escolhidas.length === 0 && classe.abrir?.pendente && classe.faltam === n && classe.lista.startsWith("pericias:"),
			`perícias: a seção da classe deveria pedir ${n} perícias num card só, com a lista do slideout (${JSON.stringify(classe && { a: classe.abrir, f: classe.faltam, l: classe.lista.slice(0, 40) })})`);
		const opcoes = classe.lista.slice(9).split("|");
		A.abrirSlideout.call(w, null, { dataset: { campo: "periciasClasse", lista: classe.lista, titulo: "x", limite: String(classe.limite) } });
		conferir(w.slideout?.multiplo && w.slideout.selecao.length === 0, "perícias: o slideout da classe abre no modo de várias escolhas");
		// marca todas as perícias da classe (uma a mais é recusada), nada é gravado antes de confirmar
		for (const k of opcoes.slice(0, n + 1)) A.focarSlideout.call(w, null, { dataset: { valor: k } });
		let so = await w.ctxSlideout();
		conferir(w.slideout.selecao.length === n && so.multiplo.contagem === `${n}/${n}` && so.cards.filter((x) => x.selecionado).length === n && w.estado.periciasClasse.length === 0,
			`perícias: no slideout, marcar ${n} (a ${n + 1}ª é recusada) sem gravar antes de confirmar (${so.multiplo?.contagem})`);
		A.focarSlideout.call(w, null, { dataset: { valor: opcoes[0] } });
		conferir(w.slideout.selecao.length === n - 1 && !w.slideout.selecao.includes(opcoes[0]), "perícias: clicar de novo desmarca");
		A.focarSlideout.call(w, null, { dataset: { valor: opcoes[0] } });
		A.confirmarSlideout.call(w, null, { dataset: {} });
		ctx = await w.ctxPericias();
		const depois = ctx.secoes.find((x) => x.campo === "periciasClasse");
		conferir(!w.slideout && w.estado.periciasClasse.length === n && opcoes.slice(0, n).every((k) => w.estado.periciasClasse.includes(k)) && depois.escolhidas.length === n && !depois.abrir.pendente && depois.faltam === 0,
			`perícias: confirmar grava as ${n} perícias de uma vez e a seção fica completa (${JSON.stringify(w.estado.periciasClasse)})`);
		// reabrir mostra as escolhidas marcadas (para trocar); cancelar não muda nada
		A.abrirSlideout.call(w, null, { dataset: { campo: "periciasClasse", lista: depois.lista, titulo: "x", limite: String(depois.limite) } });
		so = await w.ctxSlideout();
		conferir(so.cards.filter((x) => x.selecionado).length === n && !so.multiplo.mudou, "perícias: reabrir o slideout traz as escolhidas marcadas");
		A.focarSlideout.call(w, null, { dataset: { valor: opcoes[1] } });
		A.fecharSlideout.call(w);
		conferir(w.estado.periciasClasse.length === n, "perícias: fechar sem confirmar descarta as marcações");
		const k = opcoes[0];
		A.focarPericia.call(w, null, { dataset: { valor: k, campo: "periciasClasse" } });
		ctx = await w.ctxPericias();
		conferir(ctx.info?.chave === k && ctx.info.campo === "periciasClasse", "perícias: a escolhida mostra o painel, com o botão de remover");
		A.removerPericia.call(w, null, { dataset: { campo: "periciasClasse", valor: k } });
		conferir(!w.estado.periciasClasse.includes(k), "perícias: remover pelo painel tira a perícia");
		// grupo "escolha uma" (campo de texto): o slideout substitui e o remover limpa
		const ou = (await w.ctxPericias()).secoes.find((x) => x.campo === "periciasOu.0");
		if (ou) {
			A.removerPericia.call(w, null, { dataset: { campo: "periciasOu.0", valor: w.estado.periciasOu[0] } });
			const vazio = (await w.ctxPericias()).secoes.find((x) => x.campo === "periciasOu.0");
			conferir(w.estado.periciasOu[0] === "" && vazio.abrir?.pendente && vazio.faltam === 1, "perícias: remover a do grupo deixa o grupo pendente");
			A.abrirSlideout.call(w, null, { dataset: { campo: "periciasOu.0", lista: vazio.lista, titulo: "x", limite: "1" } });
			conferir(!w.slideout.multiplo, "perícias: o grupo \"escolha uma\" continua com escolha única");
			A.fecharSlideout.call(w);
		}
		// a mesma perícia não pode ser da classe e por Inteligência (nem do grupo "escolha uma")
		{
			// Inteligência +2: duas perícias por Inteligência (senão o ajuste descarta a escolhida)
			const w2 = await novo({ ...c.estado(dados), atrPontos: { for: 2, des: 2, con: 1, int: 2, sab: 0, car: -1 } });
			w2.estado.periciasClasse = [];
			w2.estado.periciasInt = [];
			const int = (await w2.ctxPericias()).secoes.find((x) => x.campo === "periciasInt");
			const daClasse = (await w2.ctxPericias()).secoes.find((x) => x.campo === "periciasClasse").lista.slice(9).split("|");
			const comum = daClasse.find((k) => int.lista.slice(9).split("|").includes(k));
			w2.definirCampo("periciasInt", [comum]);
			let ctx2 = await w2.ctxPericias();
			conferir(!ctx2.secoes.find((x) => x.campo === "periciasClasse").lista.slice(9).split("|").includes(comum), `perícias: ${comum}, escolhida por Inteligência, não aparece na lista da classe`);
			w2.definirCampo("periciasInt", []);
			w2.definirCampo("periciasClasse", [comum]);
			ctx2 = await w2.ctxPericias();
			conferir(!ctx2.secoes.find((x) => x.campo === "periciasInt").lista.slice(9).split("|").includes(comum), `perícias: ${comum}, escolhida na classe, não aparece na lista por Inteligência`);
			// estado antigo com a mesma perícia nas duas: fica na da classe e abre a vaga por Inteligência
			w2.estado.periciasInt = [comum];
			w2.definirCampo("nome", "outro");
			conferir(w2.estado.periciasClasse.includes(comum) && !w2.estado.periciasInt.includes(comum), "perícias: repetida na classe e por Inteligência, sai a de Inteligência");
		}
		console.log("  ✓ perícias: cards das escolhidas, um slideout por seção com várias escolhas, remover no painel");
	}

	// 2. slideout de poderes gerais: os tipos no topo filtram a lista
	{
		const w = await novo(c.estado(dados));
		A.abrirSlideout.call(w, null, { dataset: { campo: "idade.poderGeral", lista: "poderGeral", titulo: "x" } });
		let so = await w.ctxSlideout();
		const tipo = so.categorias?.[1];
		conferir(so.categorias?.[0]?.nome === "Todos" && so.categorias[0].selecionado && tipo && so.grupos.length > 1, "slideout: os tipos no topo, com \"Todos\" marcado");
		A.filtrarCategoriaSlideout.call(w, null, { dataset: { valor: tipo.valor } });
		so = await w.ctxSlideout();
		conferir(so.grupos.length === 1 && so.grupos[0].titulo === tipo.valor && so.grupos[0].cards.length === tipo.qtd && so.categorias.find((x) => x.valor === tipo.valor).selecionado,
			`slideout: filtrar por ${tipo.valor} mostra só esse tipo (${tipo.qtd})`);
		A.filtrarCategoriaSlideout.call(w, null, { dataset: { valor: "" } });
		conferir((await w.ctxSlideout()).grupos.length > 1, "slideout: \"Todos\" volta à lista inteira");
		console.log(`  ✓ slideout: ${so.categorias.length - 1} tipos para filtrar`);
	}

	// 3. Herdeiro: Herança pode ser escolhida duas vezes (um poder só, com a nota)
	{
		const w = await novo({ ...c.estado(dados), origens: { principal: { nome: "Herdeiro", beneficios: [], grupos: {}, escolhasPoder: {}, itens: { 0: "Anel de sinete" } } } });
		const campo = "origens.principal.beneficios";
		const iOrigem = w.passos().findIndex((p) => p.id === "origem");
		let info = (await w.ctxOrigem("principal")).info;
		conferir(!info.beneficios.some((b) => b.id === "poder2:Herança"), "Herança: a 2ª vez só aparece com a Herança marcada");
		A.alternar.call(w, null, { dataset: { campo, valor: "poder:Herança", limite: "2" } });
		info = (await w.ctxOrigem("principal")).info;
		conferir(info.beneficios.some((b) => b.id === "poder2:Herança" && /2\.000/.test(b.detalhe)), "Herança: marcada, aparece a 2ª vez (item de até T$ 2.000)");
		A.alternar.call(w, null, { dataset: { campo, valor: "poder2:Herança", limite: "2" } });
		conferir(w.pendencia(w.passos()[iOrigem]) === null, `Herança duas vezes: os dois benefícios, sem pendência (${w.pendencia(w.passos()[iOrigem])})`);
		const pl = w.plano();
		const herancas = pl.gruposPoderes.flatMap((g) => g.poderes).filter((p) => p.name === "Herança");
		conferir(herancas.length === 1 && /T\$ 2\.000/.test(pl.ajustesRaciais[herancas[0].uuid]?.anotacao ?? ""), "Herança duas vezes: um poder na ficha, anotado com o item de até T$ 2.000");
		A.alternar.call(w, null, { dataset: { campo, valor: "poder:Herança", limite: "2" } });
		conferir(!w.estado.origens.principal.beneficios.length, "Herança: desmarcar tira também a 2ª vez");
		console.log("  ✓ Herdeiro: Herança duas vezes");
	}

	// 5–7. devoção: fundamentalismo, Centelha Mágica
	{
		const w = await novo({ ...c.estado(dados), devoto: true, divindade: "Wynna", poderesConcedidos: ["Centelha Mágica"] });
		const iDev = w.passos().findIndex((p) => p.id === "devocao");
		conferir(/Centelha Mágica: escolha 1 magia/.test(w.pendencia(w.passos()[iDev]) ?? ""), `Centelha Mágica: sem a magia, pendência (${w.pendencia(w.passos()[iDev])})`);
		let ctx = await w.ctxDevocao();
		const card = ctx.info.poderes.find((p) => p.nome === "Centelha Mágica");
		conferir(card?.escolha?.ehMagias && card.escolha.lista === "magiaRacial:devocao.centelhaMagica", `Centelha Mágica: abaixo do poder, o botão de escolher a magia (${JSON.stringify(card?.escolha)?.slice(0, 120)})`);
		const opcoes = w.opcoesSlideout(card.escolha.lista);
		const tipos = new Set(opcoes.map((o) => dados.magias.find((m) => m.uuid === o.valor)?.system.tipo));
		conferir(opcoes.length && tipos.has("arc") && tipos.has("div") && opcoes.every((o) => Number(dados.magias.find((m) => m.uuid === o.valor)?.system.circulo) === 1),
			"Centelha Mágica: a lista tem magias arcanas e divinas, só de 1º círculo");
		const divina = opcoes.find((o) => dados.magias.find((m) => m.uuid === o.valor)?.system.tipo === "div");
		A.abrirSlideout.call(w, null, { dataset: { campo: card.escolha.campo, lista: card.escolha.lista, titulo: "x", limite: "1" } });
		A.confirmarSlideout.call(w, null, { dataset: { valor: divina.valor } });
		conferir(w.pendencia(w.passos()[iDev]) === null, `Centelha Mágica: com a magia, sem pendência (${w.pendencia(w.passos()[iDev])})`);
		const pl = w.plano();
		conferir(pl.magiasPoderesClasse.some((m) => m.doc.uuid === divina.valor && m.prefixo === "D"), "Centelha Mágica: a magia entra na ficha com o prefixo dos concedidos (D)");
		w.definirCampo("poderesConcedidos", []);
		conferir(!Object.keys(w.estado.devocaoEscolhas ?? {}).length, "Centelha Mágica: tirar o poder descarta a magia escolhida");

		// fundamentalista: o texto aparece ao marcar (ou o aviso de que não está cadastrado)
		w.definirCampo("divindade", "Khalmyr");
		w.definirCampo("fundamentalista", true);
		ctx = await w.ctxDevocao();
		conferir(ctx.info.fundamentalista && ctx.info.podeSerFundamentalista && w.poderesConcedidosPermitidos() === 2, "fundamentalista de deus maior: permitido, com o poder extra");
		conferir(/oferecê-la a qualquer pessoa/.test(ctx.info.fundamentalismo), "fundamentalista de Khalmyr: o texto do fundamentalismo dele aparece");
		conferir(dados.divindades.filter((d) => !d.menor && !d.caido).every((d) => d.fundamentalismo), "todos os deuses maiores têm o texto do fundamentalismo");
		console.log("  ✓ devoção: Centelha Mágica com a magia; fundamentalista de deus maior");
	}
	if (sup) {
		const dadosSup = await dadosCom({ suplementos: true, supDivindades: true, supOrigensRegionais: true, origemDupla: true });
		const menor = dadosSup.divindades.find((d) => d.menor);
		if (menor) {
			const w = await novo({ ...c.estado(dadosSup), devoto: true, divindade: "Khalmyr", fundamentalista: true, poderesConcedidos: dadosSup.divindades.find((d) => d.nome === "Khalmyr").poderes.slice(0, 2) });
			w.definirCampo("divindade", menor.nome);
			const ctx = await w.ctxDevocao();
			conferir(!w.estado.fundamentalista && ctx.info && !ctx.info.podeSerFundamentalista && w.poderesConcedidosPermitidos() === 1,
				`deus menor (${menor.nome}): sem fundamentalismo (sai o poder extra)`);
			w.estado.fundamentalista = true;
			conferir(w.poderesConcedidosPermitidos() === 1, "deus menor: mesmo com o estado antigo marcado, não ganha o poder extra");
			console.log(`  ✓ deus menor (${menor.nome}): não pode ser fundamentalista`);
		} else conferir(false, "deus menor: o suplemento não trouxe deuses menores");

		// 4. origem regional: busca pelo local e pelo poder único
		const w = await novo(c.estado(dadosSup));
		const ctx = await w.ctxOrigem("regional");
		const o = ctx.origens.find((x) => x.busca.split(" ").length > 1);
		const def = dadosSup.origensRegionais.find((x) => x.nome === o.nome);
		conferir(o && o.busca.includes(o.nome) && def.poderes.every((n) => o.busca.includes(n)) && /local/.test(ctx.placeholder),
			`origem regional: a busca acha pelo local e pelos poderes (${o?.busca?.slice(0, 80)})`);
		console.log("  ✓ origem regional: busca pelo local e pelo poder");
	}
}

/* ---------- Drigg: raça nova do construtor (atributos e três habilidades próprias) ---------- */
{
	console.log("\nDrigg:");
	const dados = await dadosCom({});
	const raca = dados.racas.find((r) => r.name === "Drigg");
	conferir(raca?.substituto && !raca.varianteDe, "a raça Drigg está na lista, como raça nova do construtor");
	const at = raca?.system.atributos ?? {};
	conferir(at.des === 2 && at.sab === 1 && at.for === -1 && at.con === 0 && at.int === 0 && at.car === 0, "atributos: Des +2, Sab +1, For –1");
	const w = new ConstrutorFicha(ator("Drigg"));
	await w._prepareContext();
	w.render = () => {};
	w.definirCampo("raca", raca.uuid);
	const poderes = w.poderesDaRaca().map((x) => x.poder);
	const nomes = poderes.map((p) => p.name);
	conferir(nomes.length === 3 && ["Arsenal Primitivo", "Faro", "Ribeirinho Diminuto"].every((n) => nomes.includes(n)), `habilidades: Arsenal Primitivo, Faro e Ribeirinho Diminuto (${nomes.join(", ")})`);
	const faro = poderes.find((p) => p.name === "Faro");
	conferir(faro?.exclusivo && faro.system.subtipo === "Drigg", "o Faro é o do drigg (exclusivo), não o do minotauro");
	conferir(dados.poderesPorNome.get("faro")?.system?.subtipo !== "Drigg", "a busca por nome continua achando o Faro do sistema");
	const mudancas = poderes.find((p) => p.name === "Ribeirinho Diminuto")?.effects.flatMap((e) => e.system.changes) ?? [];
	const valor = (k) => mudancas.find((c) => c.key === k)?.value;
	conferir(valor("system.tracos.tamanho") === "peq" && valor("system.attributes.movement.walk.base") === 6 && valor("system.attributes.movement.swim.base") === "@attributes.movement.walk.base",
		"Ribeirinho Diminuto: Pequeno, deslocamento 6m e natação igual ao terrestre");
	const devotos = dados.divindades.filter((d) => d.devotos?.racas?.includes("Drigg")).map((d) => d.nome).sort().join(", ");
	conferir(devotos === "Allihanna, Hyninn, Megalokk, Oceano", `devotos (deuses maiores): ${devotos}`);
}

/* ---------- Deuses caídos: Glórienn, Keenn, Ragnar e Tauron ---------- */
{
	console.log("\nDeuses caídos:");
	const dados = await dadosCom({});
	const caidos = dados.divindades.filter((d) => d.caido);
	conferir(caidos.map((d) => d.nome).join(", ") === "Glórienn, Keenn, Ragnar, Tauron", `quatro deuses caídos (${caidos.map((d) => d.nome).join(", ")})`);
	const doc = (n) => dados.poderesPorNome.get(n.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase());
	const faltam = caidos.flatMap((d) => d.poderes).filter((n) => doc(n)?.system?.tipo !== "concedido");
	conferir(!faltam.length, `todos os poderes concedidos existem (faltam: ${faltam.join(", ") || "nenhum"})`);
	conferir(caidos.every((d) => d.descricao && d.crencas && d.simbolo && d.energia && d.arma && d.devotosTexto && d.obrigacoes), "todos com a ficha completa");
	conferir(!dados.regrasPoderesClasse["Linhagem Abençoada Básica"].opcoes.some((o) => caidos.some((d) => d.nome === o.valor)), "Linhagem Abençoada: só deuses maiores");
	const novos = dados.poderes.filter((p) => p.substituto && caidos.some((d) => d.nome === p.system?.subtipo));
	conferir(novos.length === 13, `13 poderes novos (${novos.length})`);
	const mud = (n) => doc(n).effects.flatMap((e) => e.system.changes);
	conferir(mud("Desprezar Cura").length === 5 && mud("Desprezar Cura").every((c) => c.value === "1 + @patamar") && doc("Desprezar Cura").effects[0].transfer, "Desprezar Cura: 2 no iniciante, +1 por patamar");
	conferir(doc("Aura Bélica").system.resistencia?.atributo === "car" && doc("Toque da Ruína").system.rolls[0].parts[0][0] === "2d12", "Aura Bélica: CD Car; Toque da Ruína: 2d12");

	const raca = (n) => dados.racas.find((r) => r.name === n);
	const classe = (n) => dados.classes.find((x) => x.name === n);
	const w = new ConstrutorFicha(ator("Caidos"));
	await w._prepareContext();
	w.render = () => {};
	w.definirCampo("raca", raca("Elfo").uuid);
	w.definirCampo("classe", classe("Guerreiro").uuid);
	w.definirCampo("devoto", true);
	w.definirCampo("divindade", "Glórienn");
	w.definirCampo("poderesConcedidos", ["Vingança Élfica"]);
	let ctx = await w.ctxDevocao();
	conferir(ctx.gruposDivindades.map((g) => `${g.titulo} ${g.divindades.length}`).join(", ") === "O Panteão 20, Deuses Caídos 4", `grupos: ${ctx.gruposDivindades.map((g) => `${g.titulo} ${g.divindades.length}`).join(", ")}`);
	conferir(ctx.info.nome === "Glórienn" && ctx.info.poderes.length === 5 && !ctx.info.impedimento, "elfo pode seguir Glórienn, com os 5 poderes");
	const plano = w.plano();
	conferir(plano.divindade === "Glórienn" && plano.gruposPoderes.flatMap((g) => g.poderes).some((p) => p.name === "Vingança Élfica"), "a divindade e o poder vão para a ficha");
	w.definirCampo("raca", raca("Elfo-do-Gelo").uuid);
	conferir(w.estado.divindade === "Glórienn", "elfo-do-gelo também é elfo: a devoção continua");
	w.definirCampo("raca", raca("Humano").uuid);
	conferir(!w.estado.divindade && !w.estado.poderesConcedidos.length, "trocar para humano tira Glórienn e o poder dela");
	ctx = await w.ctxDevocao();
	const bloqueados = ctx.divindades.filter((d) => d.bloqueado).map((d) => d.nome).join(", ");
	conferir(bloqueados === "Glórienn", `humano guerreiro: só Glórienn bloqueada (${bloqueados})`);
	w.definirCampo("classe", classe("Paladino").uuid);
	conferir(["Tauron"].every((n) => !w.impedimentoDivindade(caidos.find((d) => d.nome === n))) && w.impedimentoDivindade(caidos.find((d) => d.nome === "Keenn")), "paladino: pode seguir Tauron, não Keenn");
	w.definirCampo("classe", classe("Cruzado").uuid);
	const vetados = dados.divindades.filter((d) => w.impedimentoDivindade(d)).map((d) => d.nome).join(", ");
	conferir(vetados === "Lena, Marah, Sszzaas, Wynna, Glórienn", `cruzado humano: como o clérigo, menos os quatro do texto da classe (e Glórienn, só para elfos): ${vetados}`);
	w.definirCampo("raca", raca("Elfo").uuid);
	conferir(caidos.every((d) => !w.impedimentoDivindade(d)), "cruzado elfo: pode seguir os quatro deuses caídos");
	console.log("  ✓ 4 deuses e 13 poderes; Glórienn só para elfos; Tauron para paladinos");
}

/* ---------- Khelk'kar: raça nova do construtor (monstro Grande, ferrão e pinças) ---------- */
{
	console.log("\nKhelk'kar:");
	const dados = await dadosCom({});
	const raca = dados.racas.find((r) => r.name === "Khelk'kar");
	conferir(raca?.substituto && !raca.varianteDe, "a raça Khelk'kar está na lista, como raça nova do construtor");
	const at = raca?.system.atributos ?? {};
	conferir(at.for === 2 && at.con === 1 && at.car === -2 && at.des === 0 && at.int === 0 && at.sab === 0, "atributos: For +2, Con +1, Car –2");
	const w = new ConstrutorFicha(ator("Khelkkar"));
	await w._prepareContext();
	w.render = () => {};
	w.definirCampo("raca", raca.uuid);
	const poderes = w.poderesDaRaca().map((x) => x.poder);
	const nomes = poderes.map((p) => p.name);
	conferir(nomes.length === 4 && ["Fera das Sanguinárias", "Ferrão", "Pinças", "Anatomia Incomum"].every((n) => nomes.includes(n)), `habilidades: Fera das Sanguinárias, Ferrão, Pinças e Anatomia Incomum (${nomes.join(", ")})`);
	const mudancas = (nome) => poderes.find((p) => p.name === nome)?.effects.flatMap((e) => e.system.changes) ?? [];
	const valor = (nome, k) => mudancas(nome).find((c) => c.key === k)?.value;
	conferir(valor("Fera das Sanguinárias", "system.detalhes.tipo") === "mon" && valor("Fera das Sanguinárias", "system.tracos.resistencias.veneno.imunidade") === true && valor("Fera das Sanguinárias", "system.attributes.sentidos.value") === "escuro",
		"Fera das Sanguinárias: monstro, imune a veneno, visão no escuro");
	conferir(valor("Anatomia Incomum", "system.tracos.tamanho") === "gra" && valor("Anatomia Incomum", "system.attributes.movement.walk.base") === 12 && valor("Anatomia Incomum", "system.attributes.movement.climb.base") === "@attributes.movement.walk.base",
		"Anatomia Incomum: Grande, deslocamento 12m e escalada igual ao terrestre");
	const dano = (nome) => poderes.find((p) => p.name === nome)?.system.rolls?.find((r) => r.type === "dano")?.parts ?? [];
	conferir(JSON.stringify(dano("Ferrão")) === JSON.stringify([["1d6+@for", "perfuracao", ""], ["1d6", "perda", ""]]), "Ferrão: 1d6 de perfuração mais 1d6 de perda de PV (veneno)");
	conferir(dano("Pinças")[0]?.[0] === "1d10+@for" && dano("Pinças")[0]?.[1] === "corte", "Pinças: 1d10 de corte");
	conferir(poderes.every((p) => p.exclusivo && p.system.subtipo === "Khelk'kar"), "as habilidades são exclusivas da raça");
	const devotos = dados.divindades.filter((d) => d.devotos?.racas?.includes("Khelk'kar")).map((d) => d.nome).sort().join(", ");
	conferir(devotos === "Kallyadranoch, Megalokk", `devotos (deuses maiores): ${devotos}`);
}

/* ---------- Naidora: raça nova do construtor (Duelo de Dragões) ---------- */
{
	console.log("\nNaidora:");
	const dados = await dadosCom({});
	const raca = dados.racas.find((r) => r.name === "Naidora");
	conferir(raca?.substituto && !raca.varianteDe && raca.fonteLivro === "Duelo de Dragões", "a raça Naidora está na lista, como raça nova do construtor");
	const at = raca?.system.atributos ?? {};
	conferir(at.des === 2 && at.car === 1 && at.con === -1 && at.for === 0 && at.int === 0 && at.sab === 0, "atributos: Des +2, Car +1, Con –1");
	const w = new ConstrutorFicha(ator("Naidora"));
	await w._prepareContext();
	w.render = () => {};
	w.definirCampo("raca", raca.uuid);
	const poderes = w.poderesDaRaca().map((x) => x.poder);
	const nomes = poderes.map((p) => p.name);
	conferir(nomes.length === 3 && ["Alma das Nuvens", "Asas Emplumadas", "Sentidos Élficos"].every((n) => nomes.includes(n)), `habilidades: Alma das Nuvens, Asas Emplumadas e Sentidos Élficos (${nomes.join(", ")})`);
	conferir(!poderes.find((p) => p.name === "Sentidos Élficos")?.substituto, "Sentidos Élficos é a habilidade do elfo do sistema");
	const asas = poderes.find((p) => p.name === "Asas Emplumadas")?.effects.flatMap((e) => e.system.changes) ?? [];
	conferir(asas.some((c) => c.key === "system.attributes.movement.fly.base" && c.value === 12) && asas.some((c) => c.key === "system.attributes.defesa.bonus" && c.value === 2) && asas.some((c) => c.key === "system.pericias.refl.bonus" && c.value === 2),
		"Asas Emplumadas: ao usar (1 PM), voo 12m e +2 na Defesa e em Reflexos");
	const devotos = dados.divindades.filter((d) => d.devotos?.racas?.includes("Naidora")).map((d) => d.nome).sort().join(", ");
	conferir(devotos === "Hyninn, Kallyadranoch, Nimb", `devotos: ${devotos}`);
	conferir(dados.idades.longevidade.some((l) => l.multiplicador === 5 && l.racas.includes("Naidora")), "longevidade x5");
}

/* ---------- Chassi Palha do golem (Ameaças de Arton): material novo, com magia ---------- */
{
	console.log("\nChassi Palha:");
	const dados = await dadosCom({ suplementos: true, supRacas: true, supPoderes: true });
	const golem = dados.racas.find((r) => r.name === "Golem" && dados.fonteSuplemento?.has(r.uuid));
	conferir(golem, "o golem do suplemento está carregado para o teste");
	if (golem) {
		const palha = dados.poderes.find((p) => p.name === "Palha" && p.substituto);
		const mud = palha?.effects.flatMap((e) => e.system.changes) ?? [];
		const val = (k) => mud.find((c) => c.key === k)?.value;
		conferir(val("system.atributos.for.bonus") === 1 && val("system.atributos.des.bonus") === 1 && val("system.tracos.resistencias.dano.bonus") === 5,
			"Palha: Força +1, Destreza +1 e redução de dano 5");
		conferir(palha?.effects.some((e) => e.system.abilityUse?.custo === -1 && e.system.abilityUse.names.includes("Controlar Plantas")), "Palha: redutor de –1 PM em Controlar Plantas");
		const w = new ConstrutorFicha(ator("Espantalho"));
		await w._prepareContext();
		w.render = () => {};
		w.definirCampo("raca", golem.uuid);
		const regra = w.escolhasRaciais().map((x) => x.regra).find((r) => r.id === "chassiGolemAmeacas");
		conferir(regra?.poder?.lista.includes("Palha"), "Palha está entre os materiais do chassi");
		w.definirCampo("racaEscolhas.chassiGolemAmeacas", { pericias: [], poderes: ["Palha"] });
		const plano = w.plano();
		conferir(plano.poderesRaciais.some((p) => p.name === "Palha"), "escolhida, a Palha entra na ficha como poder racial");
		const magia = plano.magiasRaciais.find((m) => m.doc.name === "Controlar Plantas");
		conferir(magia?.atributo === "for", `Controlar Plantas entra na ficha com Força como atributo-chave (${magia?.atributo})`);

		// Topiaria: atributos e Natureza Vegetal (imunidades)
		const topiaria = dados.poderes.find((p) => p.name === "Topiaria" && p.substituto);
		const mudT = topiaria?.effects.flatMap((e) => e.system.changes) ?? [];
		const valT = (k) => mudT.find((c) => c.key === k)?.value;
		conferir(valT("system.atributos.des.bonus") === 2 && valT("system.atributos.sab.bonus") === 1 && valT("system.atributos.int.bonus") === -1,
			"Topiaria: Destreza +2, Sabedoria +1 e Inteligência –1");
		const imunes = mudT.filter((c) => c.key === "system.tracos.ic.value").map((c) => c.value);
		conferir(imunes.includes("atordoamento") && imunes.includes("metamorfose"), "Topiaria: Natureza Vegetal (imune a atordoamento e metamorfose)");
		conferir(regra?.poder?.lista.includes("Topiaria"), "Topiaria está entre os materiais do chassi");
		const w2 = new ConstrutorFicha(ator("Arbusto"));
		await w2._prepareContext();
		w2.render = () => {};
		w2.definirCampo("raca", golem.uuid);
		w2.definirCampo("racaEscolhas.chassiGolemAmeacas", { pericias: [], poderes: ["Topiaria"] });
		conferir(w2.plano().poderesRaciais.some((p) => p.name === "Topiaria"), "escolhida, a Topiaria entra na ficha como poder racial");
	}
}

/* ---------- Poderes gerais de raça do construtor (Drigg, Khelk'kar, Nagah, Salamandra, Lâmia, Elfo-do-Gelo) ---------- */
{
	console.log("\nPoderes de raça novos:");
	const { poderRacialPermitido } = await import("../scripts/poderes-raciais.js");
	const { criarLeitorPreRequisitos } = await import("../scripts/nivel.js");
	const { normalizar } = await import("../scripts/regras.js");
	// com as raças do suplemento (Nagah)
	const dados = await dadosCom({ suplementos: true, supRacas: true, supPoderes: true });
	conferir(dados.racas.some((r) => /^Nagah/.test(r.name)), "as raças do suplemento (Nagah) estão carregadas para o teste");
	const p = (nome) => dados.poderes.find((x) => x.name === nome && x.substituto);
	const pode = (nome, raca) => poderRacialPermitido(dados, p(nome), raca);
	const esperado = {
		"Artesão de Ossos": ["Drigg"],
		"Braços Mutantes": ["Khelk'kar"],
		"Pressionar": ["Khelk'kar"],
		"Cauda Preênsil": ["Salamandra", "Nagah (Fêmea)", "Nagah (Macho)"],
		"Magia Sedutora": ["Lâmia", "Nagah (Fêmea)"],
		"Marca de Beluhga": ["Elfo-do-Gelo"]
	};
	for (const [nome, racas] of Object.entries(esperado)) {
		const nagahCarregado = dados.racas.some((r) => /^Nagah/.test(r.name));
		const testadas = racas.filter((r) => !/^Nagah/.test(r) || nagahCarregado);
		conferir(p(nome) && testadas.every((r) => pode(nome, r)), `${nome}: aparece para ${testadas.join(", ")}`);
		conferir(!pode(nome, "Humano") && !pode(nome, "Elfo"), `${nome}: não aparece para humano nem para elfo`);
	}
	// Galope Atropelador: de qualquer raça, com o pré-requisito Cascos (correção em data/pre-requisitos.json)
	conferir(pode("Galope Atropelador", "Humano") && pode("Galope Atropelador", "Manotauro"), "Galope Atropelador: sem restrição de raça");
	const correcoes = JSON.parse(fs.readFileSync(path.join(raizModulo, "data/pre-requisitos.json"), "utf8"));
	const ler = criarLeitorPreRequisitos(dados, correcoes);
	const galope = ler(p("Galope Atropelador"));
	conferir(galope?.condicoes.length === 1 && galope.condicoes[0].tipo === "poder" && normalizar(galope.condicoes[0].nome) === "cascos" && !galope.naoReconhecidos.length,
		`Galope Atropelador: pré-requisito Cascos (${JSON.stringify(galope?.condicoes)})`);
	const sedutora = ler(p("Magia Sedutora"));
	conferir(sedutora?.condicoes[0]?.tipo === "atributo" && sedutora.condicoes[0].atributo === "car" && sedutora.condicoes[0].min === 1, "Magia Sedutora: pré-requisito Car 1");
	conferir(p("Galope Atropelador").system.ativacao?.execucao === "full" && p("Galope Atropelador").system.ativacao?.custo === 2, "Galope Atropelador: ação completa e 2 PM");

	// Tabela "Poderes de Raça": poderes de outras raças liberados para estas (uma versão de cada)
	const { PODERES_DE_OUTRAS_RACAS } = await import("../scripts/poderes-raciais.js");
	const base = (nome) => normalizar(nome).replace(/\s*\([^)]*\)\s*$/, "").trim();
	const geraisPara = (raca) => dados.poderes.filter((x) => x.system?.tipo === "geral" && poderRacialPermitido(dados, x, raca));
	for (const [raca, nomes] of Object.entries(PODERES_DE_OUTRAS_RACAS)) {
		if (!dados.racas.some((r) => r.name === raca)) {
			conferir(false, `${raca}: a raça não está nos dados`);
			continue;
		}
		const lista = geraisPara(raca);
		for (const nome of nomes) {
			const versoes = lista.filter((x) => base(x.name) === base(nome));
			conferir(versoes.length === 1, `${raca}: ${nome} aparece uma vez (${versoes.map((x) => x.name).join(", ") || "nenhuma"})`);
		}
	}
	conferir(geraisPara("Elfo-do-Gelo").some((x) => x.name === "Familiar de Água") && geraisPara("Salamandra").some((x) => x.name === "Familiar de Fogo"), "Familiar de Água (elfo-do-gelo) e Familiar de Fogo (salamandra)");
	conferir(!geraisPara("Humano").some((x) => ["entre as pernas", "familiar de agua", "familiar de fogo", "estirpe arcana"].includes(base(x.name))), "humano não recebe esses poderes");
	const hynne = geraisPara("Hynne").filter((x) => base(x.name) === "entre as pernas").map((x) => x.name);
	conferir(hynne.length === 1 && hynne[0] === "Entre as Pernas (Hynne)", `hynne continua só com a versão dele (${hynne.join(", ")})`);
	const goblin = geraisPara("Goblin").filter((x) => base(x.name) === "entre as pernas").map((x) => x.name);
	conferir(goblin.length === 1 && goblin[0] === "Entre as Pernas (Goblin)", `goblin continua só com a versão dele (${goblin.join(", ")})`);
}

/* ---------- Qareen ubaneri (Dragão Brasil 233): atributos próprios e Linhagem Kipane no lugar de Desejos ---------- */
{
	console.log("\nQareen ubaneri:");
	const A = ConstrutorFicha.DEFAULT_OPTIONS.actions;
	const dados = await dadosCom({});
	const raca = dados.racas.find((r) => r.name === "Qareen Ubaneri");
	conferir(raca?.varianteDe === "Qareen" && raca.fonteLivro === "Dragão Brasil 233", "a raça variante Qareen Ubaneri está na lista, como variante de qareen");
	const w = new ConstrutorFicha(ator("Ubaneri"));
	await w._prepareContext();
	w.render = () => {};
	w.definirCampo("raca", raca.uuid);
	const iRaca = w.passos().findIndex((p) => p.id === "raca");
	const ctx = await w.ctxRaca();
	const nomes = w.poderesDaRaca().map((x) => x.poder.name);
	conferir(nomes.includes("Linhagem Kipane") && !nomes.includes("Desejos") && nomes.includes("Resistência Elemental") && nomes.includes("Tatuagem Mística"),
		`habilidades: as de qareen, com Linhagem Kipane no lugar de Desejos (${nomes.join(", ")})`);
	conferir(raca.system.atributos.sab === 1 && raca.system.atributos.car === 0 && raca.system.atributos.int === 0, "atributos: Sabedoria +1 (sem o Carisma +2 e a Inteligência +1 do qareen)");
	// +1 em dois atributos à escolha, sem a Sabedoria (a tela só oferece os da lista)
	const dinamicos = ctx.info.dinamicos?.map((x) => x.chave) ?? [];
	conferir(ctx.info.qtdDinamicos === 2 && dinamicos.length === 5 && !dinamicos.includes("sab"), `atributos: +1 em dois atributos à escolha, sem Sabedoria (${ctx.info.qtdDinamicos}: ${dinamicos.join(", ")})`);
	w.definirCampo("racaAtributos", ["for", "des"]);
	conferir(w.racial("for") === 1 && w.racial("des") === 1 && w.racial("sab") === 1, "com Força e Destreza escolhidas: For +1, Des +1, Sab +1");
	conferir(/ancestral|Linhagem Kipane/i.test(w.pendencia(w.passos()[iRaca]) ?? ""), `sem o ancestral, o passo Raça fica pendente (${w.pendencia(w.passos()[iRaca])})`);
	// o ancestral: um dos seis poderes, pelo slideout da escolha
	const regra = w.escolhasRaciais().find((x) => x.poder.name === "Linhagem Kipane")?.regra;
	const esc = w.ctxEscolhaRacial(poder(dados, "Linhagem Kipane"), regra);
	const opcoes = w.opcoesSlideout(esc.listaPoder).map((o) => o.valor);
	conferir(opcoes.length === 6 && ["Água", "Ar", "Fogo", "Luz", "Terra", "Trevas"].every((a) => opcoes.includes(`Linhagem Kipane - ${a}`)), `os seis ancestrais na lista (${opcoes.join(", ")})`);
	A.abrirSlideout.call(w, null, { dataset: { campo: esc.campoPoderes, lista: esc.listaPoder, titulo: "x", limite: "1" } });
	A.confirmarSlideout.call(w, null, { dataset: { valor: "Linhagem Kipane - Terra" } });
	conferir(!/ancestral|Kipane/i.test(w.pendencia(w.passos()[iRaca]) ?? ""), `com o ancestral, a pendência não fala mais dele (${w.pendencia(w.passos()[iRaca])})`);
	const raciais = w.plano().gruposPoderes.find((g) => g.raciais)?.poderes.map((p) => p.name) ?? [];
	conferir(raciais.includes("Linhagem Kipane") && raciais.includes("Linhagem Kipane - Terra"), `na ficha: Linhagem Kipane e o ancestral (${raciais.join(", ")})`);
	const terra = poder(dados, "Linhagem Kipane - Terra");
	conferir(terra.effects.some((e) => e.system.changes.some((c) => c.key === "system.pericias.atle.bonus" && c.value === 2)) && /manobras de combate/.test(terra.system.description.value),
		"Linhagem Kipane - Terra: +2 em Atletismo no efeito, manobras no texto");
	console.log("  ✓ conferido (atributos, Linhagem Kipane no lugar de Desejos, os seis ancestrais, o escolhido na ficha)");
}

/* ---------- Místico, nova versão (origem-mistico.pdf), e origens regionais de Ubani ---------- */
if (sup) {
	console.log("\nMístico (nova versão) e origens de Ubani:");
	const dados = await dadosCom({ suplementos: true, supClasses: true, supPoderes: true, supMagias: true, supOrigensRegionais: true, origemDupla: true });
	const classe = dados.classes.find((c) => c.name === "Místico");
	conferir(classe?.substituto && /Misticismo \(Int\) e Vontade \(Sab\), mais 4/.test(classe.system.description.value), "a classe Místico é a nova versão (descrição do construtor)");
	const r = dados.regrasClasses["Místico"];
	conferir(r && r.fixas.join() === "mist,vont" && r.numero === 4 && r.opcoes.length === 9 && r.proficiencias.join() === "marcial", `perícias e proficiências do místico novo (${r?.fixas} | ${r?.numero} de ${r?.opcoes?.join(",")} | ${r?.proficiencias})`);
	conferir(r?.conjurador?.atributo === "sab" && r.conjurador.escolas === 3 && r.conjurador.quantidade === 2, "magias: arcanas, Sabedoria, 3 escolas, 2 magias + Criar Elementos");

	const w = new ConstrutorFicha(ator("Kanu"));
	await w._prepareContext();
	w.render = () => {};
	w.estado = mergeObject(w.estado, {
		nome: "Kanu",
		raca: porNome(dados.racas, "Humano", "raça").uuid,
		racaAtributos: ["sab", "con", "des"],
		racaEscolhas: { versatil: { pericias: ["atle", "inti"], poderes: [] } },
		atrModo: "pontos",
		atrPontos: { for: 1, des: 1, con: 2, int: 0, sab: 3, car: 0 },
		classe: classe.uuid,
		classePoderEscolhas: { afinidadeElemental: "fogo" },
		magiasEscolas: ["evo", "trm", "con"],
		origens: {
			principal: { nome: "Acólito", beneficios: ["pericia:cura"], grupos: {}, itens: {} },
			regional: { nome: "Ubani", beneficios: ["poder:Celebrante da Vida"], grupos: {}, itens: {} }
		},
		devoto: false,
		equip: { arma: arma(dados, "simples"), armaMarcial: arma(dados, "marcial"), armadura: "" },
		dinheiro: 10
	});
	w.estado.magias = magiasDe(w, 2);
	const habilidades = w.poderesDaClasse().map((x) => x.poder.name);
	conferir(["Afinidade Elemental", "Combate Elemental", "Magias (Místico)"].every((n) => habilidades.includes(n)), `1º nível: Afinidade Elemental, Combate Elemental e Magias (${habilidades.join(", ")})`);
	conferir(w.periciasTreinadas().has("dipl") && w.periciasTreinadas().has("reli"), "Celebrante da Vida treina Diplomacia e Religião");
	const plano = w.plano();
	conferir(plano.magiasPoderesClasse.some((x) => x.doc.name === "Criar Elementos" && x.atributo === "sab"), "Criar Elementos entra na ficha (Sabedoria)");
	const itens = (plano.itens ?? []).map((i) => i.nome);
	conferir(itens.includes("Traje da corte") && itens.includes("Símbolo sagrado"), `itens do Celebrante da Vida (${itens.join(", ")})`);
	const criados = [];
	const atorFicha = {
		...ator("Kanu"), system: { detalhes: {}, attributes: {} },
		update: async () => {}, setFlag: async () => {}, unsetFlag: async () => {},
		createEmbeddedDocuments: async (tipo, lista) => { criados.push(...lista); return lista.map((d) => ({ ...d, update: async () => {} })); }
	};
	await aplicarNaFicha(atorFicha, plano, dados);
	const afinidade = criados.find((i) => /Afinidade Elemental$/.test(i.name));
	const mudancas = (afinidade?.effects ?? []).flatMap((e) => e.system?.changes ?? []);
	conferir(mudancas.some((c) => c.key === "system.tracos.resistencias.fogo.bonus" && /5 \* min\(4, max\(1, floor\(\(@nvl\.mistico \+ 2\) \/ 4\)\)\)/.test(c.value)),
		`Afinidade Elemental (fogo): redução de fogo 5 por círculo no efeito (${JSON.stringify(mudancas)})`);
	conferir(/Escolha \(construtor\):<\/strong> Fogo \(fogo; Combate Elemental: em chamas\)/.test(afinidade?.system?.description?.value ?? ""), "o elemento (com a condição do Combate Elemental) fica anotado na Afinidade");
	conferir(w.regrasClasse.opcoes.includes("acro") && !dados.regrasClasses["Místico"].opcoes.includes("acro"), "Afinidade (fogo): Acrobacia entra na lista de perícias da classe");
	conferir(/Os Seis Elementos/.test(poder(dados, "Afinidade Elemental").system.description.value) && /Expressão natural/.test(poder(dados, "Afinidade Elemental").system.description.value), "a Afinidade traz a tabela dos seis elementos e as expressões naturais");
	const guia = poder(dados, "Guia Elemental (Terra)");
	conferir(guia && /Arremesso de Rocha/.test(guia.system.description.value) && guia.system.ativacao?.custo === 2, "os guias elementais existem, com as ordens e o custo de invocar");
	const andar = poder(dados, "Andar pelas Paredes");
	conferir(andar.effects.some((e) => e.system.changes.some((c) => c.key === "system.attributes.movement.climb.base" && c.value === "@attributes.movement.walk.base")), "Andar pelas Paredes: escalada igual ao deslocamento");
	const combate = criados.find((i) => /Combate Elemental$/.test(i.name));
	conferir(combate?.effects?.some((e) => e.system.onuse && e.system.abilityUse.aumenta && e.system.changes[0].value === "1d6"), "Combate Elemental: +1d6 por PM (efeito ao usar que aumenta)");
	const ubani = dados.origensRegionais.find((o) => o.nome === "Ubani");
	conferir(["Ajudante Nato (Ubani)", "Bori Enredado", "Celebrante da Vida", "Verdugo da Morte"].every((n) => ubani?.poderes.includes(n)), `as quatro origens novas na região Ubani (${ubani?.poderes.join(", ")})`);
	const bori = poder(dados, "Bori Enredado");
	conferir(bori.effects.some((e) => e.system.changes.some((c) => c.key === "system.attributes.pm.bonus.total" && c.value === 3)) && bori.effects.some((e) => e.system.onuse && e.system.changes.some((c) => c.key === "cd")), "Bori Enredado: +3 PM, +2 Misticismo e +1 na CD das magias");
	conferir(poder(dados, "Ajudante Nato")?.system?.subtipo === "Qareen", "o Ajudante Nato do qareen (Heróis de Arton) continua valendo pelo nome");
	console.log("  ✓ conferido (classe nova, Afinidade com o elemento, Criar Elementos, origens de Ubani)");
}

/* ---------- Amigo dos Animais e Taverneiro: o item da origem é escolhido ---------- */
{
	console.log("\nItens de origem com escolha:");
	const c = CENARIOS[0];
	const dados = await dadosCom(c.config);
	const novo = async (nome, origemNome) => {
		const wiz = new ConstrutorFicha(ator(nome));
		await wiz._prepareContext();
		wiz.estado = mergeObject(wiz.estado, c.estado(dados));
		wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
		wiz.estado.origens.principal = { nome: origemNome, beneficios: [], grupos: {}, escolhasPoder: {}, escolhasMagia: {}, itens: {} };
		return wiz;
	};
	const naFicha = async (wiz) => {
		const criados = [];
		const a = {
			...ator(wiz.actor.name), system: { detalhes: {}, attributes: {} },
			update: async () => {}, setFlag: async () => {}, unsetFlag: async () => {},
			createEmbeddedDocuments: async (tipo, lista) => { criados.push(...lista); return lista.map((d) => ({ ...d, update: async () => {} })); }
		};
		await aplicarNaFicha(a, wiz.plano(), dados);
		return criados;
	};

	// Amigo dos Animais: Montaria (Cão de Caça, Cavalo ou Trobo), do compêndio de parceiros, como poder de origem
	{
		const wiz = await novo("Amigo", "Amigo dos Animais");
		wiz.estado.origens.principal.beneficios = ["pericia:ades", "pericia:cava"];
		const passo = wiz.passos().find((p) => p.id === "origem");
		conferir(/Montaria/.test(wiz.pendencia(passo) ?? ""), `Amigo dos Animais: sem montaria, a origem fica pendente (${wiz.pendencia(passo)})`);
		const item = (await wiz.ctxOrigem("principal")).info.itens[0];
		const opcoes = wiz.opcoesSlideout(item.lista).map((o) => o.valor);
		conferir(JSON.stringify(opcoes) === JSON.stringify(["Montaria: Cão de Caça", "Montaria: Cavalo", "Montaria: Trobo"]), `Amigo dos Animais: as três montarias para escolher (${opcoes.join(", ")})`);
		wiz.slideout = { campo: item.campo, lista: item.lista, titulo: "x", foco: "", filtro: "" };
		ConstrutorFicha.DEFAULT_OPTIONS.actions.confirmarSlideout.call(wiz, null, { dataset: { valor: "Montaria: Cavalo" } });
		conferir(wiz.pendencia(passo) === null, `Amigo dos Animais: com a montaria, sem pendência (${wiz.pendencia(passo)})`);
		const poderes = wiz.plano().gruposPoderes.flatMap((g) => g.poderes.map((p) => `${g.prefixo} - ${p.name}`));
		conferir(poderes.includes("O - Montaria: Cavalo"), `Amigo dos Animais: a montaria entra como poder de origem (${poderes.join(", ")})`);
		conferir(!wiz.plano().itens.some((i) => /montaria|cavalo/i.test(i.nome)), "Amigo dos Animais: a montaria não vira item de inventário");
		const criados = await naFicha(wiz);
		conferir(criados.some((i) => i.name === "O - Montaria: Cavalo" && i.type === "poder"), "Amigo dos Animais: o poder de parceiro vai para a ficha");
		console.log("  ✓ Amigo dos Animais: escolhe Cão de Caça, Cavalo ou Trobo; a montaria entra como poder de origem");
	}
	// Taverneiro: rolo de macarrão ou martelo de carne
	{
		const wiz = await novo("Taverneiro", "Taverneiro");
		wiz.estado.origens.principal.beneficios = ["pericia:dipl", "pericia:joga"];
		const passo = wiz.passos().find((p) => p.id === "origem");
		conferir(/itens da origem/.test(wiz.pendencia(passo) ?? ""), `Taverneiro: sem o item, a origem fica pendente (${wiz.pendencia(passo)})`);
		const item = (await wiz.ctxOrigem("principal")).info.itens[0];
		conferir(JSON.stringify(wiz.opcoesSlideout(item.lista).map((o) => o.valor)) === JSON.stringify(["Rolo de macarrão", "Martelo de carne"]), "Taverneiro: rolo de macarrão ou martelo de carne");
		wiz.slideout = { campo: item.campo, lista: item.lista, titulo: "x", foco: "", filtro: "" };
		ConstrutorFicha.DEFAULT_OPTIONS.actions.confirmarSlideout.call(wiz, null, { dataset: { valor: "Martelo de carne" } });
		conferir(wiz.pendencia(passo) === null && wiz.plano().itens.some((i) => i.nome === "Martelo de carne"), "Taverneiro: o martelo de carne vai para os itens");
		const criados = await naFicha(wiz);
		conferir(criados.some((i) => i.name === "Martelo de carne" && i.type === "arma") && !criados.some((i) => i.name === "Rolo de macarrão"), "Taverneiro: só o item escolhido vai para a ficha");
		console.log("  ✓ Taverneiro: escolhe entre rolo de macarrão e martelo de carne");
	}
}

/* ---------- Duplo Feérico (Atlas de Arton, Pondsmânia): habilidade de 1º nível de outra classe ---------- */
if (sup) {
	console.log("\nDuplo Feérico:");
	const c = CENARIOS.find((x) => x.nome.includes("Futura Lenda"));
	const dados = await dadosCom(c.config);
	const wiz = new ConstrutorFicha(ator("Duplo"));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, c.estado(dados));
	wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
	const regiao = dados.origensRegionais.find((o) => o.poderes.includes("Duplo Feérico"));
	conferir(!!regiao, "Duplo Feérico: benefício de uma origem regional (Pondsmânia)");
	wiz.estado.origens.regional = { nome: regiao.nome, beneficios: ["poder:Duplo Feérico"], grupos: {}, escolhasPoder: {}, escolhasMagia: {}, itens: {} };
	const regional = wiz.passos().find((p) => p.id === "origem" && p.sub === "regional");
	const campo = "origens.regional.escolhasPoder.Duplo Feérico";
	const doPlano = () => wiz.plano().gruposPoderes.flatMap((g) => g.poderes.map((p) => `${g.prefixo} - ${p.name}`));

	const card = (await wiz.ctxOrigem("regional")).info.beneficios.find((b) => b.id === "poder:Duplo Feérico");
	conferir(card?.grupo?.lista === "habilidadeOutraClasse" && card.grupo.campo === campo, `Duplo Feérico: o benefício abre a lista de habilidades de outras classes (${JSON.stringify(card?.grupo)})`);
	conferir(/Duplo Feérico: escolha a habilidade de classe/.test(wiz.pendencia(regional) ?? ""), `Duplo Feérico: sem escolha, fica pendente (${wiz.pendencia(regional)})`);
	const opcoes = wiz.opcoesSlideout("habilidadeOutraClasse");
	const classes = new Set(opcoes.map((o) => o.grupo));
	conferir(!classes.has("Guerreiro") && !opcoes.some((o) => o.valor === "Ataque Especial"), "Duplo Feérico: a própria classe (Guerreiro) fica de fora");
	conferir(["Arcanista", "Bárbaro", "Bardo", "Bucaneiro", "Caçador", "Cavaleiro", "Clérigo", "Druida", "Inventor", "Ladino", "Lutador", "Nobre", "Paladino"].every((k) => classes.has(k)),
		`Duplo Feérico: as outras 13 classes do livro básico (${[...classes].join(", ")})`);
	conferir(["Fúria", "Ataque Furtivo", "Magias (Clérigo)"].every((n) => opcoes.some((o) => o.valor === n)), "Duplo Feérico: Fúria, Ataque Furtivo e Magias (Clérigo) estão na lista");
	console.log(`  ✓ Duplo Feérico: ${opcoes.length} habilidades de ${classes.size} classes, sem as do Guerreiro`);

	// uma habilidade comum: entra como poder de origem, com a anotação
	wiz.slideout = { campo, lista: "habilidadeOutraClasse", titulo: "x", foco: "", filtro: "" };
	ConstrutorFicha.DEFAULT_OPTIONS.actions.confirmarSlideout.call(wiz, null, { dataset: { valor: "Fúria" } });
	conferir(wiz.pendencia(regional) === null && doPlano().includes("O - Fúria"), `Duplo Feérico: Fúria entra como poder de origem (${doPlano().join(", ")})`);
	const furia = poder(dados, "Fúria");
	conferir(/habilidade de Bárbaro/.test(wiz.plano().ajustesRaciais[furia.uuid]?.anotacao ?? ""), "Duplo Feérico: a habilidade fica anotada como de outra classe");

	// Magias: pede a magia; +1 PM e sem o atributo-chave nos PM
	wiz.slideout = { campo, lista: "habilidadeOutraClasse", titulo: "x", foco: "", filtro: "" };
	ConstrutorFicha.DEFAULT_OPTIONS.actions.confirmarSlideout.call(wiz, null, { dataset: { valor: "Magias (Clérigo)" } });
	conferir(/escolha a magia de Magias \(Clérigo\)/.test(wiz.pendencia(regional) ?? ""), `Duplo Feérico: com Magias, pede a magia (${wiz.pendencia(regional)})`);
	const card2 = (await wiz.ctxOrigem("regional")).info.beneficios.find((b) => b.id === "poder:Duplo Feérico");
	conferir(card2?.grupo2?.lista === "magiaHabilidade:Magias (Clérigo)", `Duplo Feérico: o cartão ganha a escolha da magia (${JSON.stringify(card2?.grupo2)})`);
	const magias = wiz.opcoesSlideout(card2.grupo2.lista);
	const docs = magias.map((o) => dados.magias.find((m) => m.uuid === o.valor));
	conferir(magias.length > 0 && docs.every((m) => Number(m.system.circulo) === 1 && ["div", "uni"].includes(m.system.tipo)), "Duplo Feérico: magias divinas ou universais de 1º círculo");
	wiz.slideout = { campo: card2.grupo2.campo, lista: card2.grupo2.lista, titulo: "x", foco: "", filtro: "" };
	ConstrutorFicha.DEFAULT_OPTIONS.actions.confirmarSlideout.call(wiz, null, { dataset: { valor: magias[0].valor } });
	conferir(wiz.pendencia(regional) === null, `Duplo Feérico: com a magia, sem pendência (${wiz.pendencia(regional)})`);
	const plano = wiz.plano();
	conferir(plano.magiasPoderesClasse.some((x) => x.doc.uuid === magias[0].valor && x.prefixo === "O" && x.atributo === "sab"), "Duplo Feérico: a magia entra com o prefixo da origem e Sabedoria");
	const criados = [];
	await aplicarNaFicha({
		...ator("DuploFicha"), system: { detalhes: {}, attributes: {} }, update: async () => {}, setFlag: async () => {}, unsetFlag: async () => {},
		createEmbeddedDocuments: async (tipo, lista) => { criados.push(...lista); return lista.map((d) => ({ ...d, update: async () => {} })); }
	}, plano, dados);
	const hab = criados.find((i) => i.name === "O - Magias (Clérigo)");
	const chaves = (hab?.effects ?? []).flatMap((e) => (e.system?.changes ?? []).map((x) => `${x.key}=${x.value}`));
	conferir(hab && !chaves.some((k) => k.startsWith("system.attributes.pm.atributos")) && chaves.includes("system.attributes.pm.bonus.total=1"), `Duplo Feérico: Magias sem o atributo-chave nos PM e com +1 PM (${chaves.join(", ")})`);
	conferir(criados.some((i) => i.type === "magia" && i.name === `O - ${magias[0].nome}`), "Duplo Feérico: a magia vai para a ficha com o prefixo O");
	console.log("  ✓ Duplo Feérico: habilidade de outra classe como poder de origem; Magias pede a magia, dá +1 PM e não soma o atributo-chave");

	// trocar a habilidade descarta a magia; trocar de classe descarta a habilidade
	wiz.slideout = { campo, lista: "habilidadeOutraClasse", titulo: "x", foco: "", filtro: "" };
	ConstrutorFicha.DEFAULT_OPTIONS.actions.confirmarSlideout.call(wiz, null, { dataset: { valor: "Fúria" } });
	conferir(!wiz.estado.origens.regional.escolhasMagia?.["Duplo Feérico"], "Duplo Feérico: trocar a habilidade descarta a magia");
	wiz.definirCampo("classe", porNome(dados.classes, "Bárbaro", "classe").uuid);
	conferir(!wiz.estado.origens.regional.escolhasPoder["Duplo Feérico"] && !wiz.opcoesSlideout("habilidadeOutraClasse").some((o) => o.valor === "Fúria"), "Duplo Feérico: trocar de classe limpa a escolha, e a lista passa a excluir a nova classe");
	console.log("  ✓ Duplo Feérico: trocar a habilidade ou a classe limpa as escolhas");
}

/* ---------- Idades Variadas: Adolescente (Origem em Construção) ---------- */
{
	console.log("\nAdolescente (Origem em Construção):");
	const c = CENARIOS[0];
	const montar = async (config) => {
		const dados = await dadosCom({ idadesVariadas: true, ...config });
		const wiz = new ConstrutorFicha(ator("Adolescente"));
		await wiz._prepareContext();
		wiz.estado = mergeObject(wiz.estado, c.estado(dados));
		wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
		wiz.definirCampo("idade.faixa", "adolescente");
		return { dados, wiz, passo: wiz.passos().find((p) => p.id === "idade") };
	};
	// origem com dois benefícios: escolhe um para excluir
	{
		const { wiz, passo } = await montar({});
		const origem = wiz.passos().find((p) => p.id === "origem");
		conferir(wiz.beneficiosPorOrigem("principal") === 2 && wiz.pendencia(origem) === null, `Adolescente: a origem continua com os 2 benefícios (${wiz.pendencia(origem)})`);
		conferir(/escolha o benefício da origem profissional/.test(wiz.pendencia(passo) ?? ""), `Adolescente: a idade pede o benefício a excluir (${wiz.pendencia(passo)})`);
		const ctx = (await wiz.ctxIdade()).info.construcao;
		conferir(ctx && !ctx.perdePericia && JSON.stringify(ctx.beneficios.map((b) => b.id)) === JSON.stringify(["pericia:cura", "pericia:reli"]), `Adolescente: lista os benefícios do Acólito (${JSON.stringify(ctx)})`);
		conferir(wiz.periciasTreinadas().has("reli"), "Adolescente: antes de excluir, Religião treinada");
		ConstrutorFicha.DEFAULT_OPTIONS.actions.definir.call(wiz, null, { dataset: { campo: "idade.excluirBeneficio", valor: "pericia:reli" } });
		conferir(wiz.pendencia(passo) === null && !wiz.plano().pericias.includes("reli") && wiz.plano().pericias.includes("cura"), "Adolescente: o benefício excluído sai da ficha e o outro fica");
		// trocar de origem invalida o excluído
		wiz.definirCampo("origens.principal.nome", "Artista");
		conferir(!wiz.estado.idade.excluirBeneficio, "Adolescente: trocar de origem descarta o benefício excluído");
		console.log("  ✓ Adolescente: escolhe o benefício da origem profissional que sai da ficha");
	}
	// origem de um benefício só (origem dupla configurada com 1): perde uma perícia de classe
	{
		const { wiz, passo } = await montar({ origemDupla: true, beneficiosOrigemDupla: 1 });
		wiz.estado.origens.principal.beneficios = ["pericia:cura"];
		conferir(wiz.perdePericiaPorIdade && /perícia de classe que perde o treinamento/.test(wiz.pendencia(passo) ?? ""), `Adolescente: origem de um benefício só pede a perícia de classe (${wiz.pendencia(passo)})`);
		const ctx = (await wiz.ctxIdade()).info.construcao;
		const lista = ctx.pericia.lista.slice(9).split("|");
		conferir(ctx.perdePericia && lista.includes("luta") && wiz.estado.periciasClasse.every((k) => lista.includes(k)), `Adolescente: as perícias de classe para perder (${lista.join(", ")})`);
		conferir(!lista.includes("atle") && !lista.includes("inti"), "Adolescente: perícias treinadas pela raça (Versátil) não entram na lista");
		ConstrutorFicha.DEFAULT_OPTIONS.actions.definir.call(wiz, null, { dataset: { campo: "idade.perderPericia", valor: "luta" } });
		conferir(wiz.pendencia(passo) === null && !wiz.plano().pericias.includes("luta"), "Adolescente: a perícia escolhida perde o treinamento");
		wiz.definirCampo("idade.faixa", "jovem");
		conferir(!wiz.estado.idade.perderPericia && wiz.plano().pericias.includes("luta"), "Adolescente: trocar de faixa devolve a perícia");
		console.log("  ✓ Adolescente: origem de um benefício só perde o treinamento numa perícia de classe");
	}
}

/* ---------- Idades Variadas: Velho e Ancião ---------- */
{
	console.log("\nVelho e Ancião:");
	const c = CENARIOS[0];
	const dados = await dadosCom({ idadesVariadas: true });
	const wiz = new ConstrutorFicha(ator("Velho"));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, c.estado(dados));
	wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
	const jovem = Object.fromEntries(["for", "des", "con", "int"].map((k) => [k, wiz.plano().atributos[k].base]));
	for (const [faixa, n, extras] of [["velho", 1, 2], ["anciao", 2, 3]]) {
		wiz.definirCampo("idade.faixa", faixa);
		const at = wiz.plano().atributos;
		conferir(["for", "des", "con"].every((k) => at[k].base === jovem[k] - n) && at.int.base === jovem.int, `${faixa}: –${n} em For, Des e Con (${JSON.stringify(at)})`);
		conferir(wiz.plano().niveisExtras === extras && wiz.semAumentoFisicoPorIdade, `${faixa}: ${extras} níveis extras e sem Aumento de Atributo físico`);
	}
	// a subida de nível não oferece Aumento de Atributo físico para quem tem Ai Minhas Costas / O Inverno da Vida
	const { lerFicha } = await import("../scripts/ficha-atual.js");
	conferir(lerFicha({ items: [{ type: "poder", name: "I - Ai Minhas Costas", system: {} }] }).semAumentoFisico, "Velho: a ficha com Ai Minhas Costas não pode Aumento de Atributo físico");
	conferir(lerFicha({ items: [{ type: "poder", name: "I - O Inverno da Vida", system: {} }] }).semAumentoFisico, "Ancião: a ficha com O Inverno da Vida não pode Aumento de Atributo físico");
	conferir(!lerFicha({ items: [{ type: "poder", name: "I - Veterano Calejado", system: {} }] }).semAumentoFisico, "Maduro: pode Aumento de Atributo físico");
	console.log("  ✓ Velho e Ancião: atributos físicos reduzidos, níveis extras e sem Aumento de Atributo físico na ficha");
	// e o plano marca a criação até o nível da idade
	const update = {};
	await aplicarNaFicha({
		...ator("VelhoFicha"), system: { detalhes: {}, attributes: {} }, update: async (u) => Object.assign(update, u), setFlag: async () => {}, unsetFlag: async () => {},
		createEmbeddedDocuments: async (tipo, lista) => lista.map((d) => ({ ...d, update: async () => {} }))
	}, wiz.plano(), dados);
	conferir(update["flags.t20-construtor-ficha.criacaoAteNivel"] === 4, `Ancião: a criação só termina no 4º nível (${update["flags.t20-construtor-ficha.criacaoAteNivel"]})`);
	console.log("  ✓ Ancião: a ficha guarda que a criação termina no 4º nível");
}

/* ---------- Velho na Futura Lenda e no Aspirante a Herói: sem Aumento de Atributo físico ---------- */
if (sup) {
	const c = CENARIOS.find((x) => x.nome.includes("Futura Lenda"));
	const dados = await dadosCom({ ...c.config, idadesVariadas: true });
	const wiz = new ConstrutorFicha(ator("Velho Lenda"));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, c.estado(dados));
	wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
	wiz.definirCampo("idade.faixa", "velho");
	wiz.slideout = { campo: "origens.regional.escolhasPoder.Futura Lenda", lista: "poderClasse", titulo: "x", foco: "", filtro: "" };
	const aumentos = wiz.opcoesSlideout("poderClasse").map((o) => o.valor).filter((n) => /^Aumento de Atributo \(/.test(n));
	conferir(JSON.stringify(aumentos) === JSON.stringify(["Aumento de Atributo (Carisma)", "Aumento de Atributo (Inteligência)", "Aumento de Atributo (Sabedoria)"]), `Velho: a Futura Lenda só oferece Aumentos mentais (${aumentos.join(", ")})`);
	wiz.estado.origens.regional.escolhasPoder["Futura Lenda"] = "Aumento de Atributo (Força)";
	const regional = wiz.passos().find((p) => p.id === "origem" && p.sub === "regional");
	conferir(/atributo físico/.test(wiz.pendencia(regional) ?? ""), `Velho: Aumento de Atributo físico escolhido antes fica pendente (${wiz.pendencia(regional)})`);
	console.log("  ✓ Velho: a Futura Lenda não oferece Aumento de Atributo físico");
}

/* ---------- Revisão: o passo que impede a criação fica marcado na barra lateral ---------- */
{
	console.log("\nRevisão:");
	const c = CENARIOS[0];
	const dados = await dadosCom(c.config);
	const wiz = new ConstrutorFicha(ator("Revisao"));
	await wiz._prepareContext();
	wiz.estado = mergeObject(wiz.estado, c.estado(dados));
	wiz.estado.periciasClasse = periciasDaClasse(wiz, 2);
	const passos = wiz.passos();
	wiz.estado.alcancado = passos.length - 1;
	wiz.indice = passos.findIndex((p) => p.id === "revisao");
	let ctx = await wiz._prepareContext();
	conferir(!ctx.passos.some((p) => p.problema), `Revisão: personagem completo, nenhum passo marcado (${ctx.passos.filter((p) => p.problema).map((p) => p.titulo).join(", ")})`);
	// tira um benefício da origem e a arma: os dois passos ficam marcados, com o motivo
	wiz.estado.origens.principal.beneficios = ["pericia:cura"];
	wiz.estado.equip.arma = "";
	ctx = await wiz._prepareContext();
	const marcados = ctx.passos.filter((p) => p.problema);
	conferir(JSON.stringify(marcados.map((p) => p.id)) === JSON.stringify(["origem", "equipamento"]) && marcados.every((p) => !p.feito), `Revisão: Origem e Equipamento marcados (${marcados.map((p) => `${p.id}: ${p.problema}`).join("; ")})`);
	conferir(/benefício/.test(marcados[0].problema), "Revisão: o passo marcado traz o motivo");
	// fora da Revisão, nada é marcado
	wiz.indice = 0;
	ctx = await wiz._prepareContext();
	conferir(!ctx.passos.some((p) => p.problema), "Revisão: só a Revisão marca os passos com problema");
	// sem nome: a própria Revisão fica marcada
	wiz.estado.origens.principal.beneficios = ["pericia:cura", "pericia:reli"];
	wiz.estado.equip.arma = arma(dados, "simples");
	wiz.estado.nome = " ";
	wiz.indice = passos.findIndex((p) => p.id === "revisao");
	ctx = await wiz._prepareContext();
	conferir(ctx.passos.filter((p) => p.problema).map((p) => p.id).join() === "revisao", "Revisão: sem nome, a própria Revisão fica marcada");
	console.log("  ✓ Revisão: os passos que impedem a criação ficam marcados na barra lateral, com o motivo");
}

/* ---------- Raças do suplemento: atributos livres, duende (Natureza Animal, tamanho, Afinidade Elemental) ---------- */
if (sup) {
	console.log("\nRaças do suplemento (atributos e duende):");
	const dados = await dadosCom({ suplementos: true, supRacas: true, supClasses: true });
	const A = ConstrutorFicha.DEFAULT_OPTIONS.actions;
	const novo = async (raca) => {
		const w = new ConstrutorFicha(ator(`Raça ${raca}`));
		await w._prepareContext();
		w.render = () => {};
		w.definirCampo("raca", porNome(dados.racas, raca, "raça").uuid);
		return w;
	};
	const marcar = (w, lista, limite) => lista.forEach((k) => A.alternar.call(w, null, { dataset: { campo: "racaAtributos", valor: k, limite: String(limite) } }));
	const gravar = async (w) => {
		const criados = [];
		const atualizado = {};
		const a = {
			...ator(w.actor.name), system: { detalhes: {}, attributes: {} },
			update: async (u) => Object.assign(atualizado, u), setFlag: async () => {}, unsetFlag: async () => {},
			createEmbeddedDocuments: async (tipo, lista) => { criados.push(...lista); return lista.map((d) => ({ ...d, update: async () => {} })); }
		};
		if (!w.estado.classe) w.estado.classe = porNome(dados.classes, "Guerreiro", "classe").uuid;
		await aplicarNaFicha(a, w.plano(), dados);
		return { criados, atualizado };
	};

	// Raças Abertas: o vampiro pode pôr dois +1 em Carisma (o atributo que a raça deixa repetir), mas não três nem o −1
	{
		const getOriginal = game.settings.get;
		game.settings.get = (modulo, chave) => (modulo === "tormenta20" && chave === "openRaces" ? true : getOriginal(modulo, chave));
		try {
			const w = await novo("Vampiro");
			conferir(w.racasAbertas && w.atributosRepetiveis().join() === "car", `Raças Abertas: o vampiro pode repetir Carisma (${w.atributosRepetiveis().join()})`);
			const mods = w.modificadoresRaca();
			const abrir = (i, k) => A.atribuirAberto.call(w, null, { dataset: { indice: String(i), valor: k } });
			const linha = (i, k) => w.ctxRacaAberta(w.raca).linhas[i].atributos.find((a) => a.chave === k);
			abrir(0, "car");
			conferir(!linha(1, "car").bloqueado, "Raças Abertas: o segundo +1 do vampiro pode ir para Carisma");
			abrir(1, "car");
			const negativo = mods.findIndex((v) => v < 0);
			conferir(linha(2, "car").bloqueado && linha(negativo, "car").bloqueado, "Raças Abertas: Carisma não aceita um terceiro modificador");
			abrir(2, "des");
			abrir(negativo, "con");
			conferir(w.racial("car") === 2 && w.racial("des") === 1 && w.racial("con") === -1, `Raças Abertas: vampiro com Carisma +2 (Car ${w.racial("car")}, Des ${w.racial("des")}, Con ${w.racial("con")})`);
			conferir(!/modificadores/.test(w.pendencia({ id: "raca" }) ?? ""), "Raças Abertas: com os modificadores distribuídos, a raça não pede mais nada deles");
			const humano = await novo("Humano");
			conferir(!humano.atributosRepetiveis().length, "Raças Abertas: raças sem a regra continuam com um modificador por atributo");
		} finally {
			game.settings.get = getOriginal;
		}
	}

	// Moreau (todas as heranças): os dois +1 podem ir para o mesmo atributo
	{
		const moreaus = dados.racas.filter((r) => /^Moreau - /.test(r.name));
		conferir(moreaus.length === 12, `Moreau: 12 heranças (${moreaus.length})`);
		const clicar = (w, k) => A.acumularAtributo.call(w, null, { dataset: { valor: k, limite: "2" } });
		for (const r of moreaus) {
			const w = await novo(r.name);
			const fixo = (k) => r.system.atributos?.[k] ?? 0;
			clicar(w, "for");
			conferir(/2 atributos/.test(w.pendencia({ id: "raca" }) ?? ""), `${r.name}: com um +1, ainda falta outro`);
			if (fixo("for")) {
				// Força fixa +1: aceita um +1 só; o segundo clique tira
				conferir(w.racial("for") === 2, `${r.name}: Força +2 com o fixo (${w.racial("for")})`);
				clicar(w, "for");
				conferir(w.racial("for") === 1, `${r.name}: Força não passa de +2 (${w.racial("for")})`);
				w.definirCampo("racaAtributos", ["for", "for"]);
				conferir(/no máximo \+2/.test(w.pendencia({ id: "raca" }) ?? ""), `${r.name}: Força +3 vira pendência`);
				continue;
			}
			clicar(w, "for");
			conferir(w.racial("for") === fixo("for") + 2 && !/atributo/.test(w.pendencia({ id: "raca" }) ?? ""), `${r.name}: +1 duas vezes em Força (${w.racial("for")})`);
			const { info } = await w.ctxRaca();
			conferir(info.dinamicosAcumulam && info.dinamicos.find((x) => x.chave === "for").valor === "+2", `${r.name}: o botão mostra +2`);
			const { atualizado } = await gravar(w);
			conferir(atualizado["system.atributos.for.racial"] === fixo("for") + 2, `${r.name}: Força racial na ficha (${atualizado["system.atributos.for.racial"]})`);
			clicar(w, "for");
			clicar(w, "des");
			clicar(w, "sab");
			conferir(w.racial("for") === fixo("for") && w.racial("des") === fixo("des") + 1 && w.racial("sab") === fixo("sab") + 1, `${r.name}: trocar por dois atributos diferentes`);
		}
		{
			// lobo: Carisma +1 fixo, mais um +1 = +2; o outro +1 vai para outro atributo
			const w = await novo("Moreau - Herança do Lobo");
			clicar(w, "car");
			clicar(w, "des");
			clicar(w, "car");
			clicar(w, "car");
			conferir(w.racial("car") === 2 && w.racial("des") === 1 && !/atributo/.test(w.pendencia({ id: "raca" }) ?? ""), `Moreau do Lobo: Carisma +2 e Destreza +1 (Car ${w.racial("car")}, Des ${w.racial("des")})`);
		}
		conferir(!(await (await novo("Humano")).ctxRaca()).info.dinamicosAcumulam, "Humano: os +1 continuam em atributos diferentes");
		const getOriginal = game.settings.get;
		game.settings.get = (modulo, chave) => (modulo === "tormenta20" && chave === "openRaces" ? true : getOriginal(modulo, chave));
		try {
			const w = await novo("Moreau - Herança do Lobo");
			[0, 1].forEach((i) => {
				conferir(!w.ctxRacaAberta(w.raca).linhas[i].atributos.find((a) => a.chave === "for").bloqueado, `Raças Abertas: o ${i + 1}º +1 do moreau pode ir para Força`);
				A.atribuirAberto.call(w, null, { dataset: { indice: String(i), valor: "for" } });
			});
			conferir(w.racial("for") === 2 && w.ctxRacaAberta(w.raca).linhas[2].atributos.find((a) => a.chave === "for").bloqueado, `Raças Abertas: moreau para em +2 em Força (${w.racial("for")})`);
		} finally {
			game.settings.get = getOriginal;
		}
		console.log("  ✓ moreau: 12 heranças, +1 duas vezes no mesmo atributo, no máximo +2");
	}
	// Galokk: For +1, Con +1 e +1 em um atributo qualquer (inclusive Força ou Constituição)
	{
		const w = await novo("Galokk");
		conferir(w.atributosLivres().qtd === 1 && w.atributosLivres().lista.length === 6, `Galokk: +1 em um atributo qualquer (${JSON.stringify(w.atributosLivres())})`);
		marcar(w, ["for", "con"], 1);
		conferir(w.estado.racaAtributos.join() === "con" && w.racial("con") === 2 && w.racial("for") === 1, `Galokk: o +1 vai para um atributo só, e pode repetir Constituição (For ${w.racial("for")}, Con ${w.racial("con")})`);
		conferir(!/atributo/.test(w.pendencia({ id: "raca" }) ?? ""), "Galokk: com o atributo escolhido, a raça não pede mais atributos");
	}
	// Meio-elfo: Int +1 e +1 em dois atributos (Inteligência de novo, nunca Constituição)
	{
		const w = await novo("Meio-Elfo");
		const d = w.atributosLivres();
		conferir(d.qtd === 2 && d.lista.includes("int") && !d.lista.includes("con"), `Meio-elfo: dois +1, Inteligência pode, Constituição não (${JSON.stringify(d)})`);
		marcar(w, ["int", "sab"], 2);
		conferir(w.racial("int") === 2 && w.racial("sab") === 1, `Meio-elfo: Inteligência +2 (${w.racial("int")})`);
	}
	// Vampiro: pode escolher Carisma de novo com os +1
	{
		const w = await novo("Vampiro");
		conferir(w.atributosLivres().lista.includes("car") && w.atributosLivres().qtd === 2, "Vampiro: Carisma entre os +1");
		marcar(w, ["car", "des"], 2);
		conferir(w.racial("car") === 2 && w.racial("con") === -1, `Vampiro: Carisma +2, Constituição –1 (${w.racial("car")}, ${w.racial("con")})`);
	}
	// Duende: Dons (+1 em dois diferentes), Natureza Animal (+1 a mais, pode somar), Duende Grande (–1 Des)
	{
		const w = await novo("Duende");
		marcar(w, ["for", "des"], 2);
		w.definirCampo("racaEscolhas.tabu", w.dados.regrasRacas["Tabu"].opcoes[0].valor);
		w.definirCampo("racaEscolhas.naturezaDuende.poderes", ["Natureza Animal"]);
		w.definirCampo("racaEscolhas.tamanhoDuende.poderes", ["Duende Grande"]);
		w.definirCampo("racaEscolhas.presenteDuende.poderes", ["Afinidade Elemental", "Voo", "Invisibilidade"]);
		conferir(/Natureza Animal: escolha o atributo/.test(w.pendenciaAtributosExtras() ?? ""), `Duende animal: pede o atributo da natureza (${w.pendenciaAtributosExtras()})`);
		let ctx = await w.ctxRaca();
		const natureza = ctx.info.poderes.find((p) => p.escolha?.campo === "racaEscolhas.naturezaDuende")?.escolha;
		const extra = natureza?.atributosExtras?.[0];
		conferir(natureza?.atributosExtras.length === 1 && extra.atributos.length === 6 && extra.pendente && extra.campo === "racaAtributosExtras.naturezaAnimal",
			"Duende animal: o cartão da Natureza mostra os seis atributos para o +1, logo abaixo da escolha");
		conferir(ctx.info.poderes.filter((p) => p.escolha?.atributosExtras?.length).length === 1, "Duende animal: os atributos aparecem só no cartão da Natureza");
		w.definirCampo("racaAtributosExtras.naturezaAnimal", "for");
		conferir(w.racial("for") === 2, `Duende animal: o +1 da natureza soma com o dos Dons (For ${w.racial("for")})`);
		conferir(w.racial("des") === 0, `Duende Grande: –1 em Destreza (Des ${w.racial("des")}, com o +1 dos Dons)`);
		// Afinidade Elemental: aparece uma vez no Presente; ao escolher, pede o elemento
		const lista = w.opcoesSlideout(w.dados.regrasRacas["Presente"].poder.lista).map((o) => o.valor);
		conferir(lista.filter((n) => /^Afinidade Elemental/.test(n)).join() === "Afinidade Elemental", `Presente: Afinidade Elemental uma vez só na lista (${lista.filter((n) => /Afinidade/.test(n))})`);
		conferir(/escolha o elemento da Afinidade Elemental/.test(w.pendencia({ id: "raca" }) ?? ""), `Afinidade Elemental: pede o elemento (${w.pendencia({ id: "raca" })})`);
		ctx = await w.ctxRaca();
		const variante = ctx.info.poderes.flatMap((p) => p.escolha?.variantes ?? [])[0];
		conferir(variante?.opcoes.map((o) => o.nome).join() === "Água,Fogo,Vegetação" && variante.pendente, "Afinidade Elemental: a tela mostra Água, Fogo e Vegetação");
		A.definir.call(w, null, { dataset: { campo: variante.campo, valor: "Afinidade Elemental (Água)" } });
		conferir(!w.pendencia({ id: "raca" }), `Duende: raça completa (${w.pendencia({ id: "raca" })})`);
		const plano = w.plano();
		const raciais = plano.gruposPoderes.find((g) => g.raciais).poderes.map((p) => p.name);
		conferir(raciais.includes("Afinidade Elemental (Água)") && !raciais.includes("Afinidade Elemental"), `Afinidade Elemental: entra na ficha o poder do elemento (${raciais.join(", ")})`);
		conferir(plano.magiasRaciais.map((m) => `${m.doc.name}/${m.atributo}`).sort().join() === "Criar Elementos/car,Névoa/car", `Afinidade (Água): Criar Elementos e Névoa com Carisma (${plano.magiasRaciais.map((m) => m.doc.name)})`);
		conferir(plano.atributos.des.racial === 0 && plano.atributos.for.racial === 2, `Duende: valores raciais no plano (${JSON.stringify(plano.atributos)})`);
		const { criados, atualizado } = await gravar(w);
		const grande = criados.find((i) => i.name === "R - Duende Grande");
		const mudancas = (i) => (i?.effects ?? []).flatMap((e) => e.system?.changes ?? e.changes ?? []);
		conferir(grande && !mudancas(grande).some((c) => /atributos\.\w+\.racial/.test(c.key)) && mudancas(grande).some((c) => c.key === "system.tracos.tamanho"),
			"Duende Grande: o –1 em Destreza vai para o valor racial da ficha (sai do efeito, que mantém o tamanho)");
		conferir(atualizado["system.atributos.des.racial"] === 0 && atualizado["system.atributos.for.racial"] === 2, "Duende: a ficha recebe os valores raciais com o +1 da natureza e o –1 do tamanho");
		const agua = criados.find((i) => i.name === "R - Afinidade Elemental (Água)");
		conferir(mudancas(agua).some((c) => c.key === "system.attributes.movement.swim.base") && agua.effects.some((e) => e.system?.abilityUse?.custo === -1),
			"Afinidade (Água): natação e o redutor de –1 PM nas magias");
		conferir(criados.some((i) => i.name === "R - Névoa") && criados.some((i) => i.name === "R - Criar Elementos"), "Afinidade (Água): as magias entram na ficha");
		// trocar a natureza tira o +1 extra
		w.definirCampo("racaEscolhas.naturezaDuende.poderes", ["Natureza Mineral"]);
		conferir(w.racial("for") === 1 && !(await w.ctxRaca()).info.poderes.some((p) => p.escolha?.atributosExtras?.length), "Duende: sem Natureza Animal, o +1 extra sai (e os atributos somem do cartão)");
	}
	console.log("  ✓ raças do suplemento: galokk, meio-elfo, vampiro, duende (natureza animal, tamanho, afinidade elemental)");
}

/* ---------- Classes do suplemento: habilidades de 1º nível iguais às da tabela do livro ---------- */
if (sup) {
	console.log("\nHabilidades de 1º nível do suplemento:");
	const dados = await dadosCom({ suplementos: true, supRacas: true, supClasses: true });
	const progressao = JSON.parse(fs.readFileSync(path.join(raizModulo, "data/progressao.json"), "utf8"));
	const ordem = (l) => [...l].sort().join(", ");
	let total = 0;
	for (const c of dados.classes.filter((x) => String(x.uuid).includes(SUPLEMENTO_ID))) {
		const daTabela = (progressao[c.name]?.niveis?.["1"]?.habilidades ?? []).map((h) => h.nome ?? h);
		// o Caminho próprio do Necromante não está na tabela
		const regra = dados.regrasClasses[c.name].habilidades.filter((n) => n !== `Caminho do Arcanista: ${c.name}`);
		conferir(daTabela.length > 0 && ordem(regra) === ordem(daTabela), `${c.name}: 1º nível [${ordem(regra)}], tabela [${ordem(daTabela)}]`);
		total++;
	}
	conferir(total > 0, "nenhuma classe do suplemento conferida");
	const tipos = dados.regrasClasses.Treinador.escolhas.find((e) => e.titulo === "Tipo")?.opcoes ?? [];
	conferir(tipos.length === 5, `Treinador: 5 tipos de Melhor Amigo para escolher (${tipos.length})`);
	console.log(`  ✓ ${total} classes iguais à tabela; Treinador escolhe entre ${tipos.length} tipos`);
}

/* ---------- Santo (suplemento): Ladainha de Combate no 1º nível (o texto dela cita "pré-requisitos") ---------- */
if (sup) {
	console.log("\nSanto:");
	const dados = await dadosCom({ suplementos: true, supRacas: true, supClasses: true });
	const w = new ConstrutorFicha(ator("Santo"));
	await w._prepareContext();
	w.render = () => {};
	w.definirCampo("classe", porNome(dados.classes, "Santo", "classe").uuid);
	w.estado.raca = porNome(dados.racas, "Humano", "raça").uuid;
	const nomes = w.plano().gruposPoderes.find((g) => g.prefixo === "1").poderes.map((p) => p.name);
	for (const n of ["Abençoado", "Código do Herói", "Ladainha de Combate"]) conferir(nomes.includes(n), `Santo: ${n} no 1º nível (${nomes})`);
	conferir(!nomes.some((n) => ["Santo Curandeiro", "Vaso do Espírito", "Mártir", "Pira Santa", "Vingador Santificado"].includes(n)), `Santo: sem habilidades de nível maior (${nomes})`);
	console.log(`  1º nível: ${nomes.join(", ")}`);
}

/* ---------- Necromante (suplemento): o Caminho do Arcanista soma Inteligência nos PM ---------- */
if (sup) {
	console.log("\nNecromante:");
	const dados = await dadosCom({ suplementos: true, supRacas: true, supClasses: true });
	const w = new ConstrutorFicha(ator("Necromante"));
	await w._prepareContext();
	w.render = () => {};
	w.definirCampo("classe", porNome(dados.classes, "Necromante", "classe").uuid);
	w.estado.raca = porNome(dados.racas, "Humano", "raça").uuid;
	const plano = w.plano();
	const daClasse = plano.gruposPoderes.find((g) => g.prefixo === "1").poderes;
	const caminho = daClasse.find((p) => p.name === "Caminho do Arcanista: Necromante");
	conferir(!!caminho, `Necromante: Caminho do Arcanista: Necromante no 1º nível (${daClasse.map((p) => p.name)})`);
	conferir(plano.ajustesRaciais[caminho?.uuid]?.pmAtributo === "int", "Necromante: o Caminho recebe Inteligência nos PM");
	const criados = [];
	const a = {
		...ator("Necromante"), system: { detalhes: {}, attributes: {} }, update: async () => {}, setFlag: async () => {}, unsetFlag: async () => {},
		createEmbeddedDocuments: async (tipo, lista) => { criados.push(...lista); return lista.map((d) => ({ ...d, update: async () => {} })); }
	};
	await aplicarNaFicha(a, plano, dados);
	const naFicha = criados.find((i) => i.name === "1 - Caminho do Arcanista: Necromante");
	conferir(naFicha?.effects.some((e) => (e.system?.changes ?? []).some((c) => c.key === "system.attributes.pm.atributos.int" && c.value === true)), "Necromante: na ficha, o Caminho soma Inteligência nos PM");
	// o Arcanista do sistema já tem o efeito no Caminho: nada é acrescentado
	const d2 = await dadosCom(CENARIOS[2].config);
	const w2 = new ConstrutorFicha(ator("Mago"));
	await w2._prepareContext();
	w2.estado = mergeObject(w2.estado, CENARIOS[2].estado(d2));
	conferir(!Object.values(w2.plano().ajustesRaciais).some((x) => x.pmAtributo), "Arcanista do sistema: o Caminho já soma o atributo, sem ajuste extra");
	console.log("  ✓ Necromante: Inteligência nos PM pelo Caminho do Arcanista");
}

/* ---------- Magias e equipamento pelo slideout ---------- */
{
	console.log("\nMagias e equipamento pelo slideout:");
	const A = ConstrutorFicha.DEFAULT_OPTIONS.actions;
	const c = CENARIOS[2]; // elfo arcanista
	const dados = await dadosCom(c.config);
	const w = new ConstrutorFicha(ator("Slideout"));
	await w._prepareContext();
	w.estado = mergeObject(w.estado, c.estado(dados));
	w.render = () => {};
	w.estado.magias = [];
	let ctx = await w.ctxMagias();
	conferir(ctx.abrir?.pendente && /faltam/.test(ctx.abrir.rotulo), `magias: um card só para abrir a lista (${JSON.stringify(ctx.abrir)})`);
	A.abrirSlideout.call(w, null, { dataset: { campo: "magias", lista: "magia", titulo: "x", limite: String(ctx.qtd) } });
	const opcoes = w.opcoesSlideout("magia").map((o) => o.valor);
	for (const u of opcoes.slice(0, ctx.qtd)) A.focarSlideout.call(w, null, { dataset: { valor: u } });
	conferir(w.estado.magias.length === 0 && w.slideout.selecao.length === ctx.qtd, "magias: marcar no slideout não grava antes de confirmar");
	A.confirmarSlideout.call(w, null, { dataset: {} });
	ctx = await w.ctxMagias();
	conferir(w.estado.magias.length === ctx.qtd && !ctx.abrir.pendente && ctx.abrir.rotulo === "Alterar magias", `magias: confirmar grava todas (${w.estado.magias.length}/${ctx.qtd})`);

	// equipamento: a tela mostra só o escolhido; a escolha é no slideout
	w.estado.equip.arma = "";
	let eq = await w.ctxEquipamento();
	const simples = eq.escolhas.find((x) => x.campo === "equip.arma");
	conferir(simples && !simples.escolhido && simples.abrir.pendente && simples.lista === "arma:simples" && !eq.escolhas.some((x) => x.cards), "equipamento: sem arma escolhida, só o card para abrir a lista");
	const armaSimples = w.opcoesSlideout("arma:simples")[0].valor;
	A.abrirSlideout.call(w, null, { dataset: { campo: "equip.arma", lista: "arma:simples", titulo: "x" } });
	conferir(!w.slideout.multiplo, "equipamento: arma é escolha única");
	A.confirmarSlideout.call(w, null, { dataset: { valor: armaSimples } });
	eq = await w.ctxEquipamento();
	conferir(w.estado.equip.arma === armaSimples && eq.escolhas.find((x) => x.campo === "equip.arma").escolhido?.nome === armaSimples && eq.info?.nome === armaSimples,
		"equipamento: a arma escolhida aparece na tela, com os detalhes no painel");
	const armadura = eq.escolhas.find((x) => x.campo === "equip.armadura");
	conferir(armadura && !armadura.abrir.pendente && armadura.lista.startsWith("nomes:"), "equipamento: armadura opcional, escolhida pelo slideout");
	const couro = armadura.lista.slice(6).split("|")[0];
	A.abrirSlideout.call(w, null, { dataset: { campo: "equip.armadura", lista: armadura.lista, titulo: "x" } });
	A.confirmarSlideout.call(w, null, { dataset: { valor: couro } });
	eq = await w.ctxEquipamento();
	conferir(w.estado.equip.armadura === couro && eq.info?.removerArmadura, "equipamento: a armadura escolhida tem o botão de tirar");
	A.removerArmadura.call(w);
	conferir(w.estado.equip.armadura === "", "equipamento: ficar sem armadura");
	console.log("  ✓ magias (várias de uma vez) e equipamento (só o escolhido na tela, escolha no slideout)");
}

if (ATUALIZAR) {
	fs.mkdirSync(path.dirname(caminhoRetrato), { recursive: true });
	fs.writeFileSync(caminhoRetrato, JSON.stringify(atual, null, 2) + "\n");
	console.log(`\nRetrato gravado em ${path.relative(process.cwd(), caminhoRetrato)} (${Object.keys(atual).length} personagens).`);
}
if (ARQ_TELAS) fs.writeFileSync(ARQ_TELAS, JSON.stringify(contextos, null, 1));
console.log(falhas ? `\n${falhas} falha(s).` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
