/**
 * Cascata de invalidações do construtor: o que cada campo do estado invalida quando muda.
 *
 * INVALIDACOES roda, na ordem da lista, as regras cujo `campo` casa com o campo alterado, só quando o
 * valor mudou de fato. AJUSTES roda depois de qualquer alteração (mesmo sem mudança) e corta o que
 * passou do limite. Nas duas, `aplicar(e, campo, valor)` roda com this = ModeloConstrutor e e = estado.
 *
 * `campo` pode ser o nome exato, uma RegExp ou uma função (campo, valor) => boolean.
 * A ordem importa: a regra de "classe" zera escolhas que a regra seguinte ("classe" ou Caminho) usa.
 */
import { ATRIBUTOS } from "../regras.js";
import { escolhaDoPoder } from "./passos/origem.js";

export const INVALIDACOES = [
	{
		campo: "raca",
		porque: "trocar de raça revoga tudo o que a raça anterior concedia",
		aplicar(e) {
			e.racaAtributos = [];
			e.racaAtributosExtras = {};
			e.racaAbertos = [];
			e.racaEscolhas = {};
			this.prepararEscolhasRaciais();
		}
	},
	{
		campo: /^racaEscolhas\./,
		porque: "uma escolha racial pode conflitar com outra",
		aplicar() {
			this.removerConflitosRaciais();
		}
	},
	{
		campo: "classe",
		porque: "trocar de classe zera tudo o que dependia dela",
		aplicar(e) {
			e.escolhasClasse = {};
			e.magiasEscolas = [];
			e.magias = [];
			e.periciasOu = [];
			e.periciasFixasManuais = [];
			e.periciasClasse = [];
			e.poderesConcedidos = [];
			e.divindade = "";
			e.devoto = null;
			e.fundamentalista = false;
			e.equip = { arma: "", armaMarcial: "", armadura: "" };
			// complicação de outra classe deixa de valer (as gerais continuam)
			if (e.complicacoes?.length && !this.complicacao) {
				e.complicacoes = [];
				e.complicacaoPoder = "";
			}
			// Futura Lenda e Duplo Feérico: o poder escolhido dependia da classe anterior (o atributo do Aspirante
			// a Herói continua); a magia da habilidade Magias do Duplo Feérico sai junto
			for (const o of Object.values(e.origens ?? {})) {
				for (const nome of Object.keys(o?.escolhasPoder ?? {})) {
					if (!escolhaDoPoder(nome)?.daClasse) continue;
					delete o.escolhasPoder[nome];
					delete o.escolhasMagia?.[nome];
				}
			}
		}
	},
	{
		campo: /^escolhasClasse\./,
		porque: "trocar o caminho limpa subescolhas que deixaram de existir",
		aplicar(e) {
			const validas = new Set(this.escolhasAtivas().map((x) => x.id));
			for (const k of Object.keys(e.escolhasClasse)) if (!validas.has(k)) delete e.escolhasClasse[k];
		}
	},
	{
		campo: (campo) => campo === "classe" || campo.startsWith("escolhasClasse."),
		porque: "trocar classe, Caminho ou Linhagem revoga as escolhas dos poderes que saíram",
		aplicar(e, campo) {
			if (campo === "classe") e.classePoderEscolhas = {};
			this.prepararEscolhasRaciais();
			this.removerConflitosRaciais();
			const c = this.conjurador;
			if (c && e.magias.length > c.quantidade) e.magias = e.magias.slice(0, c.quantidade);
		}
	},
	{
		campo: "magiasEscolas",
		porque: "magias de escolas que saíram deixam de estar disponíveis",
		aplicar(e) {
			const validas = new Set(this.magiasDisponiveis().map((m) => m.uuid));
			e.magias = e.magias.filter((u) => validas.has(u));
		}
	},
	{
		campo: "periciasFixasManuais",
		porque: "perícia que virou fixa da classe sai das escolhidas",
		aplicar(e, campo, valor) {
			const fixas = new Set(valor);
			e.periciasClasse = e.periciasClasse.filter((k) => !fixas.has(k));
			e.periciasInt = e.periciasInt.filter((k) => !fixas.has(k));
		}
	},
	{
		campo: /^periciasOu/,
		porque: "perícia obrigatória escolhida sai das perícias da classe",
		aplicar(e) {
			const ja = this.periciasTreinadas({ ate: "classe" });
			e.periciasClasse = e.periciasClasse.filter((k) => !ja.has(k));
		}
	},
	{
		campo: /^origens\.\w+\.nome$/,
		porque: "trocar de origem zera os benefícios escolhidos",
		aplicar(e, campo) {
			const sub = campo.split(".")[1];
			Object.assign(e.origens[sub], { beneficios: [], grupos: {}, escolhasPoder: {}, escolhasMagia: {}, itens: {}, amnPericia: "", amnPoder: "" });
		}
	},
	{
		campo: /^origens\.\w+\.escolhasPoder\./,
		porque: "Duplo Feérico: outra habilidade descarta a magia escolhida para a habilidade Magias",
		aplicar(e, campo) {
			const [, sub, , ...nome] = campo.split(".");
			delete e.origens[sub]?.escolhasMagia?.[nome.join(".")];
		}
	},
	{
		campo: "divindade",
		porque: "poderes concedidos são do deus anterior",
		aplicar(e) {
			e.poderesConcedidos = [];
		}
	},
	{
		campo: "complicacoes",
		porque: "trocar ou tirar a complicação zera o poder geral escolhido por ela",
		aplicar(e) {
			e.complicacaoPoder = "";
		}
	},
	{
		campo: "idade.faixa",
		porque: "trocar de faixa zera as complicações e o poder geral de idade e o que a Origem em Construção tirou",
		aplicar(e) {
			e.idade.complicacoes = [];
			e.idade.poderGeral = "";
			e.idade.excluirBeneficio = "";
			e.idade.perderPericia = "";
		}
	},
	{
		campo: (campo, valor) => campo === "idade.poderGeral" && !valor,
		porque: "Adulto: tirar o poder geral de Já Vi Coisas devolve a complicação de idade que vinha com ele",
		aplicar(e) {
			e.idade.complicacoes = [];
		}
	},
	{
		campo: /^classePoderEscolhas\.([^.]+)\.item$/,
		porque: "Protótipo e afins (item superior): trocar o item base invalida a melhoria",
		aplicar(e, campo) {
			const id = /^classePoderEscolhas\.([^.]+)\.item$/.exec(campo)[1];
			if (e.classePoderEscolhas[id]) e.classePoderEscolhas[id].melhoria = "";
		}
	},
	{
		campo: (campo, valor) => campo === "devoto" && valor === false,
		porque: "deixar de ser devoto tira divindade, poderes concedidos e fundamentalismo",
		aplicar(e) {
			e.divindade = "";
			e.poderesConcedidos = [];
			e.fundamentalista = false;
		}
	},
	{
		campo: (campo, valor) => campo === "fundamentalista" && !valor,
		porque: "deixar de ser fundamentalista devolve o poder concedido extra",
		aplicar(e) {
			e.poderesConcedidos = e.poderesConcedidos.slice(0, this.poderesConcedidosPermitidos());
		}
	},
	{
		campo: (campo) => campo === "atrModo" || campo === "atrFixo.arranjo",
		porque: "outra modalidade ou arranjo desfaz a atribuição dos valores (a janela também solta o dado selecionado)",
		aplicar(e) {
			for (const k of ATRIBUTOS) e.atrFixo.atribuicao[k] = "";
		}
	}
];

export const AJUSTES = [
	{
		porque: "a mesma perícia não vale em duas seções: fica na primeira (grupo da classe, depois da classe, depois por Inteligência)",
		aplicar(e) {
			const ou = new Set(e.periciasOu.filter(Boolean));
			if (e.periciasClasse.some((k) => ou.has(k))) e.periciasClasse = e.periciasClasse.filter((k) => !ou.has(k));
			const antes = new Set([...ou, ...e.periciasClasse]);
			if (e.periciasInt.some((k) => antes.has(k))) e.periciasInt = e.periciasInt.filter((k) => !antes.has(k));
		}
	},
	{
		porque: "perícias por Inteligência acima do permitido são descartadas",
		aplicar(e) {
			const nInt = this.qtdPericiasInt;
			if (e.periciasInt.length > nInt) e.periciasInt = e.periciasInt.slice(0, nInt);
		}
	},
	{
		porque: "vendas de itens que deixaram de existir são descartadas (ex.: trocou a arma vendida)",
		aplicar(e) {
			if (!e.vendas?.length) return;
			const iniciais = this.plano({ semVendas: true }).itens;
			e.vendas = this.vendas(iniciais).indices.map((i) => iniciais[i].nome);
		}
	},
	{
		porque: "deus que só aceita certas raças (Glórienn: elfos): trocar para outra raça tira a divindade e os poderes concedidos dela",
		aplicar(e) {
			const div = e.divindade && this.dados?.divindades.find((d) => d.nome === e.divindade);
			if (!div?.apenasRacas || !this.impedimentoDivindade(div)) return;
			e.divindade = "";
			e.poderesConcedidos = [];
			e.fundamentalista = false;
		}
	},
	{
		porque: "deuses menores não têm devotos fundamentalistas (sai o fundamentalismo e o poder concedido extra)",
		aplicar(e) {
			if (!e.fundamentalista || !e.divindade || this.podeSerFundamentalista()) return;
			e.fundamentalista = false;
			e.poderesConcedidos = e.poderesConcedidos.slice(0, this.poderesConcedidosPermitidos());
		}
	},
	{
		porque: "escolhas internas dos poderes concedidos: as dos escolhidos no formato certo; as dos que saíram (ex.: a magia da Centelha Mágica) são descartadas",
		aplicar() {
			this.prepararEscolhasDevocao();
		}
	},
	{
		porque: "Origem em Construção: o benefício excluído tem de estar entre os escolhidos na origem profissional, e a perícia perdida entre as de classe",
		aplicar(e) {
			if (!e.idade) return;
			if (e.idade.excluirBeneficio && !this.beneficiosExcluiveis().some((b) => b.id === e.idade.excluirBeneficio)) e.idade.excluirBeneficio = "";
			if (e.idade.perderPericia && !(this.perdePericiaPorIdade && this.periciasClassePerdiveis().includes(e.idade.perderPericia))) e.idade.perderPericia = "";
		}
	},
	{
		porque: "Especialista: só perícias treinadas, até o limite pela Inteligência",
		aplicar(e) {
			if (!Array.isArray(e.classePoderEscolhas?.especialista)) return;
			const treinadas = this.periciasTreinadas();
			e.classePoderEscolhas.especialista = e.classePoderEscolhas.especialista
				.filter((k) => treinadas.has(k)).slice(0, this.qtdEspecialista);
		}
	}
];

/** A regra vale para este campo (e valor)? */
export function casa(regra, campo, valor) {
	const c = regra.campo;
	if (typeof c === "string") return c === campo;
	if (c instanceof RegExp) return c.test(campo);
	return c(campo, valor);
}
