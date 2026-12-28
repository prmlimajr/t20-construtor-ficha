/**
 * Distinções (Heróis de Arton / Deuses de Arton, compêndio "Distinções" do Suplementos de Arton).
 * Os poderes de uma distinção só podem ser escolhidos por quem tem a marca dela ("… (Marca)").
 * A distinção de um poder é a pasta logo abaixo da raiz do compêndio: "Distinções - HdA / Mestre
 * Cozinheiro / Ingredientes Monstruosos" → "Mestre Cozinheiro" (o subtipo nem sempre é o nome dela).
 * Funções puras, sem Foundry.
 */
import { normalizar } from "./regras.js";

const RE_MARCA = /\(marca\)\s*$/i;

export function ehMarca(poder) {
	return RE_MARCA.test(poder?.name ?? "");
}

/**
 * @param {{uuid: string, name: string, pasta: string, subtipo?: string}[]} poderes  poderes do compêndio de distinções
 * @returns {{porPoder: Map<string, string>, marcas: Map<string, string[]>}}
 *   porPoder: uuid → distinção; marcas: distinção → nomes das marcas
 */
export function indexarDistincoes(poderes) {
	const porPoder = new Map();
	const marcas = new Map();
	for (const p of poderes) {
		const partes = String(p.pasta ?? "").split(" / ").map((s) => s.trim()).filter(Boolean);
		const distincao = partes[1] ?? p.subtipo ?? partes[0];
		if (!distincao) continue;
		porPoder.set(p.uuid, distincao);
		if (RE_MARCA.test(p.name)) {
			if (!marcas.has(distincao)) marcas.set(distincao, []);
			marcas.get(distincao).push(p.name);
		}
	}
	return { porPoder, marcas };
}

/** Distinção a que o poder pertence, ou null. */
export function distincaoDoPoder(dados, poder) {
	return dados.distincoes?.porPoder?.get(poder?.uuid) ?? null;
}

/**
 * O poder pode aparecer numa lista de escolha? Poderes que não são de distinção sempre podem.
 * As marcas nunca aparecem (entrar numa distinção não é uma escolha de poder comum).
 * @param {(nome: string) => boolean} temPoder  a ficha tem o poder? (na criação: ninguém tem marca)
 */
export function poderDistincaoPermitido(dados, poder, temPoder = () => false) {
	const distincao = distincaoDoPoder(dados, poder);
	if (!distincao) return true;
	if (ehMarca(poder)) return false;
	return (dados.distincoes.marcas.get(distincao) ?? []).some((m) => temPoder(m));
}

/**
 * Marcas que podem entrar pela "Admissão em distinção" na subida de nível: as das distinções do construtor
 * e as do compêndio "Distinções" do Suplementos de Arton. Sem repetir nomes, por distinção e nome.
 * @param {(poder) => boolean} permitido  marcas do suplemento: a chave "Poderes" do suplemento está ligada?
 *   (as do construtor sempre entram)
 * @returns {object[]} os documentos das marcas
 */
export function marcasDeAdmissao(dados, poderes, permitido = () => true) {
	const vistos = new Set();
	const comDistincao = [];
	for (const p of poderes ?? []) {
		if (!ehMarca(p) || vistos.has(p.name)) continue;
		// as do construtor trazem a distinção no próprio poder; as do suplemento, pelo índice (pasta)
		const distincao = distincaoDoPoder(dados, p) ?? p.distincao ?? null;
		if (!distincao || !(p.substituto || permitido(p))) continue;
		vistos.add(p.name);
		comDistincao.push({ p, distincao });
	}
	return comDistincao
		.sort((a, b) => a.distincao.localeCompare(b.distincao, "pt-BR") || a.p.name.localeCompare(b.p.name, "pt-BR"))
		.map((x) => x.p);
}

/**
 * Poderes de distinção que entram na lista de poderes gerais (todos menos as marcas). O compêndio traz os
 * do Dracomante Real com o tipo "ability".
 */
export function ehPoderDeDistincao(dados, poder) {
	return !!distincaoDoPoder(dados, poder) && poder.type === "poder" && !ehMarca(poder) && ["geral", "distincao", "ability"].includes(poder.system?.tipo);
}

/**
 * Separa da descrição da marca o que fala da admissão na distinção. As marcas do construtor trazem um
 * parágrafo "<strong>Admissão.</strong> …"; as do suplemento, em geral, não trazem (só os benefícios da
 * marca); algumas citam a admissão no meio do texto (Amalkhan): esse parágrafo vai para a admissão.
 * @returns {{admissao: string|null, resto: string}} HTML
 */
export function separarAdmissao(html) {
	const texto = String(html ?? "");
	const paragrafos = texto.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) ?? [];
	const titulo = /^<p\b[^>]*>\s*<(strong|b)>\s*admiss[aã]o\.?\s*<\/\1>\s*/i;
	const comTitulo = paragrafos.filter((p) => titulo.test(p));
	const escolhidos = comTitulo.length ? comTitulo : paragrafos.filter((p) => /admiss[aã]o/i.test(p.replace(/<[^>]+>/g, "")));
	if (!escolhidos.length) return { admissao: null, resto: texto };
	let resto = texto;
	for (const p of escolhidos) resto = resto.replace(p, "");
	const admissao = escolhidos.map((p) => p.replace(titulo, "<p>")).join("");
	return { admissao, resto: resto.trim() };
}

const indicesAdmissao = new WeakMap();

/**
 * Requisitos de admissão do livro (data/admissoes.json) para uma marca, ou null. A chave é o nome da
 * marca sem "(Marca)", comparado sem acentos e sem diferença de maiúsculas ("Desprezar os Pequenos (marca)",
 * "Tradição da Cura (Marca)" no compêndio).
 * @param {Object<string, {distincao: string, admissao: string}>} admissoes
 * @returns {string|null} HTML
 */
export function admissaoDoLivro(admissoes, nomeMarca) {
	if (!admissoes) return null;
	if (!indicesAdmissao.has(admissoes)) {
		indicesAdmissao.set(admissoes, new Map(Object.entries(admissoes).map(([k, v]) => [normalizar(k), v.admissao])));
	}
	const chave = normalizar(String(nomeMarca ?? "").replace(RE_MARCA, "").trim());
	return indicesAdmissao.get(admissoes).get(chave) ?? null;
}
