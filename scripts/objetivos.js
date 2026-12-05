/**
 * Objetivos heroicos (regra opcional, Tormenta20 cap. 4 — SDD/fontes/objetivosheroicos.pdf).
 *
 * O objetivo escolhido na criação vira um poder na ficha ("OH - Objetivo Heroico: Desafio"), com o texto do jogador no
 * topo da descrição e a automação do benefício:
 *  - Desafio: rolagem de 2d4 PM temporários ao usar o poder;
 *  - Descoberta, Liderança, Obra, Riqueza e Vingança: efeitos "ao usar" que o jogador marca na janela
 *    do teste (ou do ataque, ou da habilidade, no caso de Vingança e Riqueza);
 *  - Salvação: efeito aplicável de +2 na Defesa, com duração de cena.
 * Funções puras (os nomes das perícias vêm de quem chama, ver nomesPericiasDoSistema).
 */
import { MODULE_ID } from "./regras.js";

export const PREFIXO_OBJETIVO = "OH";
const ICONE = "icons/sundries/flags/banner-flag-white.webp";
const AVISO_DIREITOS = "Conteúdo de Tormenta20 protegido por direitos autorais da Jambô Editora. Uso pessoal: não compartilhe nem redistribua.";

/** Regras comuns a todos os objetivos (vão no fim da descrição do poder). */
const REGRAS_GERAIS = "<p><strong>Benefício.</strong> No início de uma cena diretamente relacionada ao seu objetivo, você recebe o benefício, que conta como uma habilidade e dura até o fim da cena. Só um benefício de objetivo por aventura; você pode deixar de recebê-lo numa cena se achar que haverá outra mais importante.</p>"
	+ "<p><strong>Penalidade.</strong> Se ao fim de uma cena você estiver mais longe do objetivo, sofre a penalidade até o fim da aventura, mesmo que seja imune ao efeito. Cenas não relacionadas ao objetivo não impõem penalidades.</p>"
	+ "<p><strong>Conclusão.</strong> Ao completar o objetivo, você recebe um benefício maior e permanente e deixa de receber benefícios e penalidades em cenas ligadas a ele. Não é possível escolher outro objetivo.</p>";

/** Os sete tipos de objetivo, na ordem do livro. */
export const OBJETIVOS = [
	{
		id: "desafio", nome: "Desafio",
		resumo: "Fazer algo muito difícil, apenas porque é difícil.",
		descricao: "Você quer fazer algo muito difícil, apenas porque é difícil. Deseja escalar o Monte do Dragão Adormecido sem equipamento, sem magias e vendado; ou vencer Laan numa corrida a pé; ou derrotar Maquius em combate desarmado após ter bebido mais do que ele.",
		beneficio: "Você recebe +2d4 PM temporários.",
		penalidade: "Você fica fatigado.",
		conclusao: "Você recebe +1 em dois atributos diferentes a sua escolha.",
		automacao: "ao usar o poder, role os 2d4 PM temporários pelo card do chat."
	},
	{
		id: "descoberta", nome: "Descoberta",
		resumo: "Aprender um conhecimento, formular uma teoria ou desvendar um mistério.",
		descricao: "Você deseja aprender um conhecimento específico, formular uma teoria ou desvendar um mistério: quer visitar todos os reinos dos deuses, descobrir como criar uma nova raça de seres vivos ou solucionar o assassinato do Rei de Salistick.",
		beneficio: "Você recebe um bônus de +2 em testes de Inteligência e de perícias baseadas nesse atributo.",
		penalidade: "Você fica frustrado.",
		conclusao: "Você recebe +1 em Inteligência e um poder geral a sua escolha.",
		automacao: "marque “Objetivo Heroico” na janela do teste de uma perícia de Inteligência ou de um teste de Inteligência (+2)."
	},
	{
		id: "lideranca", nome: "Liderança",
		resumo: "Ascender socialmente e conquistar uma posição de destaque.",
		descricao: "Você quer ascender socialmente e conquistar uma posição de destaque: Alto Comandante da Ordem da Luz, irmão mais velho da Companhia dos Irmãos ou o próximo Ayrrak de Lamnor. Você é movido pela ambição, ou talvez seja o legítimo herdeiro de algum título.",
		beneficio: "Você recebe +2 em testes de Carisma e de perícias baseadas nesse atributo.",
		penalidade: "Você fica alquebrado.",
		conclusao: "Você recebe +1 em Carisma e uma estrutura ou benefício equivalente, a critério do mestre.",
		automacao: "marque “Objetivo Heroico” na janela do teste de uma perícia de Carisma ou de um teste de Carisma (+2)."
	},
	{
		id: "obra", nome: "Obra",
		resumo: "Construir uma obra monumental, nunca vista em Arton.",
		descricao: "Você deseja construir uma obra monumental, algo nunca visto em Arton. Por exemplo, uma estátua maior que a de Sckhar, uma ponte ligando os dois continentes ou uma embarcação capaz de cruzar o éter divino.",
		beneficio: "Você recebe +2 em testes de resistência e 1d4 PM temporários.",
		penalidade: "Você fica abalado.",
		conclusao: "Você recebe +1 em Constituição e os benefícios de sua obra (provavelmente uma base, domínio, negócio ou veículo, a critério do mestre).",
		automacao: "marque “Objetivo Heroico” na janela dos testes de Fortitude, Reflexos e Vontade (+2); ao usar o poder, role os 1d4 PM temporários pelo card do chat."
	},
	{
		id: "riqueza", nome: "Riqueza",
		resumo: "Dinheiro, pura e simplesmente.",
		descricao: "Você quer dinheiro, pura e simplesmente. Não é o mesmo que ascensão social, pois não envolve reconhecimento ou legitimidade. Para cumprir este objetivo, você deve acumular uma quantidade de tibares decidida pelo mestre (provavelmente um milhão!). Equipamento, patrimônio, domínios, propriedades e outros bens não contam para o cumprimento do objetivo, apenas dinheiro vivo!",
		beneficio: "O custo em PM de suas habilidades é reduzido em –1.",
		penalidade: "Você fica alquebrado.",
		conclusao: "Escolha uma habilidade com custo em PM. O custo em PM para usá-la é reduzido em –2 PM (cumulativo com outras reduções). Além disso, agora você pode gastar o dinheiro guardado!",
		automacao: "marque “Objetivo Heroico” na janela de uso de um poder ou magia (–1 PM no custo)."
	},
	{
		id: "salvacao", nome: "Salvação",
		resumo: "Ajudar, encontrar ou resgatar uma pessoa ou toda uma população.",
		descricao: "Você deseja ajudar, encontrar ou resgatar uma pessoa necessitada, perdida ou aprisionada. Como alternativa, pode querer ajudar toda uma população. Por exemplo, quer libertar seu irmão da Fortaleza Hardof, devolver a divindade a Tilliann ou reformar toda a Favela dos Goblins.",
		beneficio: "Você recebe +2 na Defesa.",
		penalidade: "Você fica vulnerável.",
		conclusao: "Você recebe +2 na Defesa e em testes de resistência, além de um parceiro mestre de um tipo a sua escolha.",
		automacao: "ao usar o poder, aplique o efeito pelo card do chat: +2 na Defesa até o fim da cena."
	},
	{
		id: "vinganca", nome: "Vingança",
		resumo: "Matar, prender ou punir quem lhe fez um grande mal.",
		descricao: "Você quer matar, prender ou punir uma pessoa ou monstro que lhe fez um grande mal. Seja quem for, deve ser um vilão poderoso: Hermann Von Krauser, Ferren Asloth ou mesmo Gatzvalith!",
		beneficio: "Uma vez por rodada, você recebe +5 em uma rolagem de dano.",
		penalidade: "Você fica fraco.",
		conclusao: "Você recebe +1 em Força e um poder de combate a sua escolha.",
		automacao: "marque “Objetivo Heroico” na janela de ataque (+5 no dano, uma vez por rodada)."
	}
];

export const OBJETIVO_POR_ID = Object.fromEntries(OBJETIVOS.map((o) => [o.id, o]));

const escapar = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Nome do efeito na janela de uso (o mesmo em todos os objetivos). */
const NOME_EFEITO = "Objetivo Heroico";

/** Efeito "ao usar" no formato do sistema: o jogador marca na janela do teste, do ataque ou da habilidade. */
function efeitoAoUsar(img, changes, { tipos, nomes = [], custo = null, descricao }) {
	return {
		name: NOME_EFEITO, img, type: "base", transfer: false, disabled: true,
		system: {
			changes: changes.map(([key, value]) => ({ key, value, type: "add", phase: "initial", priority: null })),
			onuse: true,
			abilityUse: { description: descricao, automatic: false, aumenta: false, custo, names: nomes, types: tipos }
		}
	};
}

/** Efeito aplicável pelo card do chat, até o fim da cena (Salvação). */
function efeitoNaCena(img, changes) {
	return {
		name: NOME_EFEITO, img, type: "base", transfer: false, disabled: false,
		duration: { value: null, units: "seconds", expiry: "sceneEnd", expired: false },
		system: { changes: changes.map(([key, value]) => ({ key, value, type: "add", phase: "initial", priority: null })), onuse: false }
	};
}

/** Rolagem de PM temporários, no formato das rolagens do sistema (ex.: Golpe Mágico do bardo). */
const rolagemPMTemporarios = (formula) => ({
	name: "PM Temporários", key: "dano0", type: "dano", parts: [[formula, "curatpm", ""]], versatil: "", adaptavel: ""
});

/**
 * Efeitos e rolagens do benefício de cada objetivo.
 * @param {string} id
 * @param {string} img
 * @param {{int: string[], car: string[], resistencias: string[]}} pericias  nomes das perícias, como o sistema os mostra
 */
function automacao(id, img, pericias) {
	switch (id) {
		case "desafio":
			return { rolls: [rolagemPMTemporarios("2d4")], effects: [] };
		case "descoberta":
		case "lideranca": {
			const atributo = id === "descoberta" ? "Inteligência" : "Carisma";
			const nomes = id === "descoberta" ? pericias.int : pericias.car;
			return {
				rolls: [],
				effects: [
					efeitoAoUsar(img, [["roll", 2]], { tipos: ["skill"], nomes, descricao: `Cena ligada ao seu objetivo heroico: +2 em perícias de ${atributo}.` }),
					// o teste de atributo não informa qual atributo é (o filtro por nome não funcionaria): vale para todos
					efeitoAoUsar(img, [["roll", 2]], { tipos: ["ability"], descricao: `Cena ligada ao seu objetivo heroico: +2 em testes de ${atributo} (só ${atributo}).` })
				]
			};
		}
		case "obra":
			return {
				rolls: [rolagemPMTemporarios("1d4")],
				effects: [efeitoAoUsar(img, [["roll", 2]], { tipos: ["skill"], nomes: pericias.resistencias, descricao: "Cena ligada ao seu objetivo heroico: +2 em testes de resistência." })]
			};
		case "riqueza":
			return {
				rolls: [],
				effects: [efeitoAoUsar(img, [], { tipos: ["power", "spell"], custo: -1, descricao: "Cena ligada ao seu objetivo heroico: –1 PM no custo da habilidade." })]
			};
		case "salvacao":
			return { rolls: [], effects: [efeitoNaCena(img, [["system.attributes.defesa.bonus", 2]])] };
		case "vinganca":
			return {
				rolls: [],
				effects: [efeitoAoUsar(img, [["dano", 5]], { tipos: ["attack"], descricao: "Cena ligada ao seu objetivo heroico: +5 em uma rolagem de dano (uma vez por rodada)." })]
			};
		default:
			return { rolls: [], effects: [] };
	}
}

/** Descrição do poder: o objetivo do jogador no topo, depois as regras do tipo e as gerais. */
export function descricaoObjetivo(def, detalhe) {
	return `<p><strong>Objetivo:</strong> ${escapar(String(detalhe ?? "").trim()) || "<em>(a definir)</em>"}</p>`
		+ `<p><em>${def.descricao}</em></p>`
		+ `<p><strong>Benefício.</strong> ${def.beneficio}</p>`
		+ `<p><strong>Penalidade.</strong> ${def.penalidade}</p>`
		+ `<p><strong>Conclusão.</strong> ${def.conclusao}</p>`
		+ `<p><em>Construtor:</em> ${def.automacao}</p>`
		+ `<hr>${REGRAS_GERAIS}`
		+ `<p class="t20cf-direitos"><em>${AVISO_DIREITOS}</em></p>`;
}

/**
 * Poder do objetivo heroico, no formato dos poderes do construtor (aplicar.js → doCompendio).
 * O nome na ficha recebe o prefixo "OH - " (grupo de poderes do plano).
 * @returns {object|null}
 */
export function poderObjetivo(id, detalhe, pericias) {
	const def = OBJETIVO_POR_ID[id];
	if (!def) return null;
	const { rolls, effects } = automacao(id, ICONE, pericias);
	return {
		// "Objetivo Heroico: Riqueza": o nome sozinho colidiria com poderes homônimos (Riqueza do nobre)
		name: `Objetivo Heroico: ${def.nome}`, type: "poder", img: ICONE,
		uuid: `${MODULE_ID}.objetivo.${id}`, _id: null,
		substituto: true,
		effects,
		system: {
			tipo: "ability", subtipo: "Objetivo Heroico",
			description: { value: descricaoObjetivo(def, detalhe) },
			ativacao: { execucao: "", custo: 0, qtd: "", condicao: "cena ligada ao objetivo heroico (uma vez por aventura)", special: "" },
			duracao: { value: 0, units: "scene", special: "" },
			rolls
		}
	};
}

/** Nomes das perícias como o sistema mostra na janela do teste (o filtro dos efeitos "ao usar" é pelo nome). */
export function nomesPericiasDoSistema() {
	const cfg = globalThis.CONFIG?.T20?.pericias ?? {};
	const nome = (k) => globalThis.game?.i18n?.localize?.(cfg[k]?.label) ?? cfg[k]?.label ?? k;
	const doAtributo = (abl) => Object.keys(cfg).filter((k) => cfg[k]?.abl === abl).map(nome);
	return {
		int: doAtributo("int"),
		car: doAtributo("car"),
		resistencias: ["fort", "refl", "vont"].filter((k) => cfg[k]).map(nome)
	};
}
