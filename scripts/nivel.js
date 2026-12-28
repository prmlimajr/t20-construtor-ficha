/**
 * Subida de nível: o que o próximo nível concede e quais poderes podem ser escolhidos.
 * Funções puras (sem Foundry), testáveis em Node com os compêndios lidos do disco.
 */
import { ALMA_LIVRE, ID_ALMA_LIVRE, PREFIXO_GRUPO, ehAlmaLivre, nivelAlmaLivre, classesDaAlmaLivre, classeAnotada } from "./alma-livre.js";
import { normalizar } from "./regras.js";
import { ELEMENTOS, escolhaDoPoder, ajusteAutomatico, escolasDaAfinidade, elementoPorDano } from "./afinidade.js";
import { extrairPreRequisito, interpretarPreRequisito, avaliarPreRequisito, podeRepetir, limiteRepeticoes } from "./pre-requisitos.js";

export const NIVEL_MAXIMO = 20;

/** Patamar do nível de personagem: 1 iniciante (1º–4º), 2 veterano (5º–10º), 3 campeão (11º–16º), 4 lenda (17º–20º). */
export const patamarDe = (nivel) => (nivel <= 4 ? 1 : nivel <= 10 ? 2 : nivel <= 16 ? 3 : 4);
/** Nomes dos poderes de Aumento de Atributo, um por atributo (compêndio do sistema: poder de classe "Geral"). */
export const AUMENTOS_DE_ATRIBUTO = ["Força", "Destreza", "Constituição", "Inteligência", "Sabedoria", "Carisma"].map((a) => `Aumento de Atributo (${a})`);
/** Aumentos de Atributo dos atributos físicos (Velho e Ancião não podem escolher). */
const AUMENTOS_FISICOS = new Set(AUMENTOS_DE_ATRIBUTO.slice(0, 3).map(normalizar));
const aumentoFisico = (nome) => AUMENTOS_FISICOS.has(normalizar(nome));
const ehAumentoDeAtributo = (nome) => /^aumento de atributo\b/.test(normalizar(nome));

/** Nomes usados nos pré-requisitos que se referem a outro poder ("Pré-requisito: Bruxo"). */
const APELIDOS_PODER = {
	bruxo: "Caminho do Arcanista: Bruxo",
	feiticeiro: "Caminho do Arcanista: Feiticeiro",
	mago: "Caminho do Arcanista: Mago"
};

/** Progressão de uma classe (variantes herdam da classe básica o que não declaram). */
export function progressaoDe(progressao, nomeClasse) {
	const p = progressao?.[nomeClasse];
	if (!p) return null;
	if (!p.base) return p;
	const base = progressaoDe(progressao, p.base) ?? {};
	// a variante herda o poder e as magias da básica; a tabela de níveis, só se não tiver a sua
	return { ...base, ...p, poder: p.poder ?? base.poder, magias: p.magias ?? base.magias, niveis: p.niveis ?? base.niveis };
}

/** Variante → classe básica: as do suplemento (suplementos.json) e as que a progressão declara com "base". */
export function variantesDe(progressao, variantes = {}) {
	const out = { ...variantes };
	for (const [nome, p] of Object.entries(progressao ?? {})) if (p?.base) out[nome] = p.base;
	return out;
}

/** Valor mais recente da tabela para uma habilidade até o nível dado (ex.: Ataque Especial +8). */
function valorAte(prog, nome, nivel) {
	let valor = null;
	for (let n = 1; n <= nivel; n++) {
		const v = prog.niveis?.[n]?.valores?.[nome];
		if (v !== undefined) valor = v;
	}
	return valor;
}

/**
 * Pré-requisitos de cada poder, interpretados uma vez só (cache por uuid).
 * correcoes: { "Nome do poder": "texto que substitui o do compêndio" | "" (sem pré-requisito) }
 */
export function criarLeitorPreRequisitos(dados, correcoes = {}) {
	const cache = new Map();
	const classesPorNome = new Map(dados.classes.map((c) => [normalizar(c.name), c.name]));
	// nome sem o complemento: "Esgrimista" → "Esgrimista (Bucaneiro)", "Ambidestria" → a geral ou a de classe;
	// e pelo nome final: "Égide Sagrada" → "Bênção da Justiça: Égide Sagrada", "animal" → "Tipo: Animal"
	const semComplemento = new Map();
	const porSufixo = new Map();
	for (const p of dados.poderes) {
		const k = normalizar(p.name).replace(/\s*\([^)]*\)\s*$/, "");
		if (!semComplemento.has(k)) semComplemento.set(k, p.name);
		const sufixo = k.includes(":") ? k.split(":").pop().trim() : null;
		if (sufixo && !porSufixo.has(sufixo)) porSufixo.set(sufixo, p.name);
	}
	const racas = new Map((dados.racas ?? []).map((r) => [normalizar(r.name), r.name]));
	const ctx = {
		ehPoder: (nome) => dados.poderesPorNome.get(normalizar(nome))?.name ?? semComplemento.get(normalizar(nome))
			?? dados.poderesPorNome.get(normalizar(APELIDOS_PODER[normalizar(nome)] ?? ""))?.name ?? porSufixo.get(normalizar(nome)) ?? null,
		ehRaca: (nome) => racas.get(normalizar(nome)) ?? null,
		ehClasse: (nome) => classesPorNome.get(normalizar(nome)) ?? null,
		ehMagia: (nome) => dados.magias.find((m) => normalizar(m.name) === normalizar(nome))?.name ?? null
	};
	return (doc) => {
		const k = doc.uuid ?? doc._id ?? doc.name;
		if (cache.has(k)) return cache.get(k);
		const texto = Object.hasOwn(correcoes, doc.name) ? correcoes[doc.name] : extrairPreRequisito(doc.system?.description?.value);
		const req = texto ? interpretarPreRequisito(texto, ctx) : null;
		cache.set(k, req);
		return req;
	};
}

/**
 * Ficha como ficará depois do nível (pré-requisitos valem no nível em que são atingidos):
 * +1 nível de personagem e da classe, e as habilidades fixas do nível já contam.
 */
function fichaProjetada(ficha, nomesClasse, habilidades) {
	const novas = new Set(habilidades.map((h) => normalizar(h)));
	// o nível novo conta para a classe e para a básica dela (variante)
	const daClasse = new Set(nomesClasse.filter(Boolean).map(normalizar));
	return {
		...ficha,
		nivel: ficha.nivel + 1,
		niveisDeClasse: (nome) => ficha.niveisDeClasse(nome) + (daClasse.has(normalizar(nome)) ? 1 : 0),
		vezesPoder: (nome) => ficha.vezesPoder(nome) + (novas.has(normalizar(nome)) ? 1 : 0),
		temPoder(nome) {
			return this.vezesPoder(nome) > 0;
		}
	};
}

/**
 * Tudo o que o próximo nível da classe concede.
 * @param {object} p { dados, progressao, ficha, classe: {nome, niveis}, lerPreRequisito, selecionavel(doc),
 *   ehGeral(doc): entra na lista de poderes gerais?, grupoGeral(doc): título do grupo na lista }
 */
export function montarNivel({
	dados, progressao, ficha, classe, lerPreRequisito, selecionavel = () => true, regrasPoderesClasse = {}, regrasClasses = {},
	ehGeral = (p) => p.system?.tipo === "geral", grupoGeral = (p) => p.system?.subtipo || "Outros",
	// homebrew: o Aumento de Atributo sai dos poderes de classe e vem ao entrar num novo patamar.
	// Quantas vezes: 1 ou 2 (true = 2, como antes da configuração); false/0 = regra desligada
	aumentoPorPatamar = false,
	// marcas que podem entrar pela admissão: as das distinções do construtor e as do compêndio do suplemento
	marcasDistincao = [],
	// nome da distinção de uma marca (as do construtor trazem em .distincao; as do suplemento, pela pasta)
	nomeDistincao = (m) => m.distincao ?? null,
	// classe da Alma Livre escolhida agora na janela (ficha que ainda não a tem anotada)
	classeAlmaLivre = null
}) {
	const prog = progressaoDe(progressao, classe.nome);
	if (!prog) return { erro: "semProgressao" };
	// classe nova (multiclasse): o 1º nível dela, com as escolhas de 1º nível da classe (classes.json)
	const nova = !!classe.nova;
	const regra = regrasClasses[classe.nome] ?? null;
	const nivelClasse = nova ? 1 : classe.niveis + 1;
	const nivelPersonagem = ficha.nivel + 1;
	if (nivelPersonagem > NIVEL_MAXIMO) return { erro: "nivelMaximo" };

	const entrada = prog.niveis?.[nivelClasse] ?? {};
	const avisos = [];
	const notas = [];
	// o item da própria classe tem preferência: variantes têm habilidades com o mesmo nome das da
	// classe básica (ex.: Briga do Atleta × Briga do Lutador), com texto e efeitos próprios
	const daClasse = new Map(dados.poderes
		.filter((p) => normalizar(p.system?.subtipo) === normalizar(classe.nome))
		.map((p) => [normalizar(p.name), p]));
	const buscar = (nome, { avisar = true } = {}) => {
		const doc = daClasse.get(normalizar(nome)) ?? dados.poderesPorNome.get(normalizar(nome)) ?? null;
		if (!doc && avisar) avisos.push(`Habilidade "${nome}" não encontrada nos compêndios.`);
		return doc;
	};
	// como o valor da tabela vai para a ficha: "rolagem" (fórmula da rolagem do poder), "anotacao"
	// (linha na descrição) ou nada (só informativo: o sistema já faz o efeito crescer)
	const modoValor = (nome) => prog.valoresNaFicha?.[nome] ?? null;
	const habilidades = [];
	// habilidade que depende de uma escolha anterior (ex.: Técnica Avançada conforme a Escola de Duelo)
	const conformes = (entrada.conforme ?? []).map((mapa) => {
		const chave = Object.keys(mapa).find((k) => ficha.temPoder(k));
		if (!chave) avisos.push(`Nenhuma das escolhas que definem a habilidade deste nível está na ficha (${Object.keys(mapa).join(", ")}).`);
		return chave ? mapa[chave] : null;
	}).filter(Boolean);
	for (const ref of [...(entrada.habilidades ?? []), ...conformes]) {
		// {nome, classe}: habilidade ou poder de outra classe (ex.: Golpe Divino do paladino para o vassalo)
		const nome = typeof ref === "string" ? ref : ref.nome;
		const doc = typeof ref === "string" ? buscar(nome)
			: dados.poderes.find((p) => normalizar(p.name) === normalizar(nome) && normalizar(p.system?.subtipo) === normalizar(ref.classe)) ?? buscar(nome);
		const jaTem = ficha.temPoder(nome);
		habilidades.push({
			nome: doc?.name ?? nome, doc, jaTem, valor: valorAte(prog, nome, nivelClasse), modo: modoValor(nome),
			corrigir: prog.corrigirFormulas?.[nome] ?? null
		});
	}
	// valores que mudam neste nível em habilidades que a ficha já tem (ex.: Ataque Especial +4 → +8)
	const valores = Object.entries(entrada.valores ?? {})
		.filter(([nome]) => !habilidades.some((h) => normalizar(h.nome) === normalizar(nome)))
		.map(([nome, valor]) => ({ nome, de: valorAte(prog, nome, nivelClasse - 1), para: valor, modo: modoValor(nome) }));

	// escolha entre habilidades (ex.: Caminho do Cavaleiro: Bastião ou Montaria); some se a ficha já tem uma.
	// Na classe nova, também as escolhas de 1º nível de classes.json (ex.: Caminho do Arcanista → Linhagem,
	// que só aparece para o Feiticeiro: "requer")
	const defsEscolhas = [...(entrada.escolhas ?? []), ...(nova ? escolhasDeClasse(regra) : [])];
	// homebrew (Aumento de Atributo por patamar): no 1º nível de um patamar novo, um ou dois Aumentos
	// (dois: em atributos diferentes)
	const patamarNovo = nivelPersonagem > 1 && patamarDe(nivelPersonagem) !== patamarDe(nivelPersonagem - 1);
	const aumentosPatamar = aumentoPorPatamar === true ? 2 : Math.max(0, Math.min(2, Number(aumentoPorPatamar) || 0));
	if (aumentosPatamar && patamarNovo) {
		for (let n = 1; n <= aumentosPatamar; n++) {
			const titulo = aumentosPatamar > 1 ? `Aumento de Atributo do patamar (${n}º)` : "Aumento de Atributo do patamar";
			// Velho e Ancião: só os atributos mentais
			const opcoes = ficha.semAumentoFisico ? AUMENTOS_DE_ATRIBUTO.filter((n) => !aumentoFisico(n)) : AUMENTOS_DE_ATRIBUTO;
			defsEscolhas.push({ id: `aumentoAtributo${n}`, titulo, opcoes, distinto: "aumentoAtributo", repetivel: true });
		}
	}
	const escolhas = defsEscolhas.map((e) => {
		const opcoes = e.opcoes.map((nome) => ({ nome, doc: buscar(nome) })).filter((o) => o.doc)
			.map((o) => ({ nome: o.doc.name, doc: o.doc, conjuracao: e.conjuracao?.[o.nome] ?? null, magiasExtra: regrasPoderesClasse[o.nome]?.magiasExtra ?? 0 }));
		// repetível (Aumento de Atributo): a escolha aparece mesmo com a ficha já tendo uma das opções
		const jaTem = e.repetivel ? null : opcoes.find((o) => ficha.temPoder(o.nome))?.nome ?? null;
		return { id: e.id, titulo: e.titulo, opcoes, requer: e.requer ?? null, jaTem, ...(e.distinto ? { distinto: e.distinto } : {}) };
	}).filter((e) => !e.jaTem && e.opcoes.length);
	// "requer" por nome → pelo uuid da opção (é o que a janela guarda nas seleções)
	for (const e of escolhas) {
		if (!e.requer) continue;
		const pai = escolhas.find((x) => x.id === e.requer.id);
		e.requer = { id: e.requer.id, uuid: pai?.opcoes.find((o) => normalizar(o.nome) === normalizar(e.requer.opcao))?.doc.uuid ?? null };
	}

	// admissão numa distinção (opcional): a marca entra na ficha e libera os poderes da distinção
	const admissao = marcasDistincao.filter((m) => !ficha.temPoder(m.name));
	if (admissao.length) {
		escolhas.push({
			id: "admissaoDistincao", titulo: "Admissão em distinção", opcional: true, requer: null,
			opcoes: admissao.map((m) => ({ nome: nomeDistincao(m) ? `${nomeDistincao(m)}: ${m.name}` : m.name, doc: m, conjuracao: null, magiasExtra: 0 }))
		});
	}

	// habilidade com uma escolha anotada que se acumula (ex.: terreno do Explorador a cada 4 níveis)
	const anotadas = (entrada.anotadas ?? []).map((a) => {
		const doc = buscar(a.habilidade);
		return { id: a.id ?? normalizar(a.habilidade), habilidade: doc?.name ?? a.habilidade, doc, titulo: a.titulo, opcoes: a.opcoes ?? [], jaTem: ficha.temPoder(a.habilidade) };
	}).filter((a) => a.doc);

	// Alma Livre sem a classe anotada (escolhida na criação ou posta à mão): pede a classe, sem obrigar
	const almaAnotada = ficha.almaLivre ? classeAnotada(dados, ficha.almaLivre.textos) : null;
	if (ficha.almaLivre && !almaAnotada) {
		const doc = buscar(ALMA_LIVRE, { avisar: false });
		if (doc) anotadas.push({ id: ID_ALMA_LIVRE, habilidade: doc.name, doc, titulo: "Classe", opcoes: classesDaAlmaLivre(dados, ficha), jaTem: true, opcional: true });
	}

	// poderes que concedem outra habilidade conforme a ficha (ex.: Herança Aprimorada → Linhagem Dracônica Aprimorada)
	const concessoes = new Map();
	for (const [poder, mapa] of Object.entries(prog.poderesConcedem ?? {})) {
		const chave = Object.keys(mapa).find((k) => ficha.temPoder(k));
		const doc = chave ? dados.poderesPorNome.get(normalizar(mapa[chave])) : null;
		if (doc) concessoes.set(normalizar(poder), doc);
	}

	const ganhaPoder = (prog.poder?.niveis ?? []).includes(nivelClasse);
	const magias = magiasDoNivel(prog, ficha, nivelClasse, regrasPoderesClasse, { classe: classe.nome, inicial: nova ? regra?.conjurador?.quantidade ?? 0 : null });

	// escolhas internas dos poderes que entram agora (data/poderes-classe.json), como no construtor:
	// ex.: Linhagem Abençoada → deus maior + uma magia divina de 1º círculo; Linhagem Dracônica → tipo de dano.
	// "opcao" é escolhida no passo Nível; "magias" vira uma vaga a mais no passo Magias.
	const internas = [];
	const vagasInternas = new Map(); // uuid da opção (ou "" para habilidade fixa) → vagas
	const comInternas = [
		...habilidades.filter((h) => h.doc && !h.jaTem).map((h) => ({ doc: h.doc, requer: null })),
		...escolhas.flatMap((e) => e.opcoes.map((o) => ({ doc: o.doc, requer: { id: e.id, uuid: o.doc.uuid } })))
	];
	for (const { doc, requer } of comInternas) {
		const base = regrasPoderesClasse[doc.name];
		if (!base) continue;
		for (const r of [base, ...(base.extras ?? [])]) {
			if (r.tipo === "opcao" && r.opcoes?.length) {
				internas.push({ id: r.id, tipo: "opcao", titulo: r.titulo, poder: doc.name, doc, regra: r, requer, opcoes: r.opcoes.map((o) => ({ valor: o.valor, nome: o.nome })) });
			} else if (r.tipo === "magias" && magias) {
				internas.push({ id: r.id, tipo: "magias", titulo: r.titulo, poder: doc.name, doc, regra: r, requer });
				const vagas = Array.from({ length: r.quantidade ?? 1 }, () => ({
					...(r.circulo ? { circulo: r.circulo } : { ate: magias.circulo }),
					...(r.tiposMagia ? { tipos: r.tiposMagia } : {}),
					...(r.escolas ? { escolasVaga: r.escolas } : {}),
					motivo: doc.name, titulo: r.titulo, interna: { uuid: doc.uuid, id: r.id }
				}));
				const chave = requer?.uuid ?? "";
				vagasInternas.set(chave, [...(vagasInternas.get(chave) ?? []), ...vagas]);
			}
		}
	}

	if (magias) {
		// atributo-chave das magias desta classe: o da escolha que a ficha tem (Caminho), o da classe, o da ficha
		const daEscolha = (regra?.escolhas ?? []).flatMap((e) => e.opcoes).find((o) => o.conjuracao && ficha.temPoder(o.poder))?.conjuracao;
		magias.atributo = daEscolha ?? regra?.conjurador?.atributo ?? ficha.conjuracao ?? null;
		// classe nova: o Caminho escolhido agora muda o atributo e pode dar magias a mais (Mago); a Linhagem
		// escolhida agora pode abrir outros tipos de magia (Abençoada: divinas) e trazer a magia dela
		magias.porEscolha = {};
		for (const e of escolhas) for (const o of e.opcoes) {
			const tipos = regrasPoderesClasse[o.nome]?.tiposMagiaExtras ?? null;
			const vagas = vagasInternas.get(o.doc.uuid) ?? [];
			if (o.conjuracao || o.magiasExtra || tipos || vagas.length) {
				magias.porEscolha[o.doc.uuid] = { atributo: o.conjuracao, extra: o.magiasExtra, ...(tipos ? { tipos } : {}), ...(vagas.length ? { vagas } : {}) };
			}
		}
		// habilidades fixas que entram agora: tipos extras e as magias delas valem sem escolha
		for (const h of habilidades) {
			const tipos = h.doc && !h.jaTem ? regrasPoderesClasse[h.doc.name]?.tiposMagiaExtras : null;
			if (tipos) magias.tipos = [...new Set([...magias.tipos, ...tipos])];
		}
		magias.vagasFixas = vagasInternas.get("") ?? [];
	}
	// Usurpar e afins: todas as magias do círculo novo entram sozinhas
	if (magias?.todas && magias.circuloNovo) magias.automaticas = magiasDisponiveis(dados, magias, ficha).filter((m) => circuloDe(m) === magias.circuloNovo);
	const projetada = fichaProjetada(ficha, [classe.nome, prog.base], habilidades.map((h) => h.nome));
	const classeBasica = prog.base ?? classe.nome;

	// Ditames do místico (e Propulsão): magias que o poder ensina por nível da classe dele ("No 6º nível,
	// aprende…"). As que a ficha já conhece ficam de fora (o livro deixa trocar por outra do mesmo círculo).
	const magiaDoCompendio = (nome) => dados.magias.find((m) => normalizar(m.name) === normalizar(nome)) ?? null;
	const ensinadas = (doc, cond) => {
		const out = { docs: [], conhecidas: [] };
		for (const x of (doc.magiasPorNivel ?? []).filter(cond)) {
			const m = magiaDoCompendio(x.nome);
			if (!m) avisos.push(`Magia "${x.nome}" (${doc.name}) não encontrada nos compêndios.`);
			else if (ficha.magias.has(normalizar(m.name))) out.conhecidas.push(m.name);
			else out.docs.push(m);
		}
		return out;
	};
	const notaConhecidas = (poder, nomes) => `${poder}: ${nomes.join(", ")} já está na ficha; o livro permite trocar por outra magia arcana de mesmo círculo de uma de suas escolas (faça a troca na ficha).`;
	const magiasDePoderes = [];
	for (const p of dados.poderes) {
		if (!p.magiasPorNivel?.length || normalizar(p.system?.subtipo) !== normalizar(classe.nome) || !ficha.temPoder(p.name)) continue;
		const e = ensinadas(p, (x) => x.nivel === nivelClasse);
		for (const doc of e.docs) magiasDePoderes.push({ poder: p.name, doc });
		if (e.conhecidas.length) notas.push(notaConhecidas(p.name, e.conhecidas));
	}
	// classe nova (multiclasse): magias que as habilidades de 1º nível dão sem escolha (Criar Elementos do místico)
	if (nova) {
		for (const h of habilidades.filter((x) => x.doc && !x.jaTem)) {
			for (const nomeMagia of regrasPoderesClasse[h.doc.name]?.magiasFixas ?? []) {
				const m = magiaDoCompendio(nomeMagia);
				if (m && !ficha.magias.has(normalizar(m.name))) magiasDePoderes.push({ poder: h.doc.name, doc: m });
			}
		}
	}
	// habilidades que se ajustam ao que a ficha tem (Comunhão Suprema: imunidade aos tipos de dano dos elementos)
	for (const h of habilidades.filter((x) => x.doc && !x.jaTem)) {
		const auto = ajusteAutomatico(h.doc.name, ficha);
		if (auto?.ajuste) h.ajuste = auto.ajuste;
		if (auto?.nota) notas.push(auto.nota);
	}
	if (magiasDePoderes.length) {
		const porPoder = new Map();
		for (const x of magiasDePoderes) (porPoder.get(x.poder) ?? porPoder.set(x.poder, []).get(x.poder)).push(x);
		for (const [poder, lista] of porPoder) notas.push(`${poder}: ${lista.map((x) => x.doc.name).join(", ")} entra${lista.length > 1 ? "m" : ""} na ficha neste nível.`);
	}

	const opcao = (doc, fichaReq = projetada, nivelDaClasse = nivelClasse) => {
		const req = lerPreRequisito(doc);
		const r = req ? avaliarPreRequisito(req, fichaReq) : { ok: true, falhas: [], avisos: [] };
		const repetivel = podeRepetir(doc.system?.description?.value);
		const jaTem = ficha.temPoder(doc.name);
		// repetível com limite (Herança: duas vezes; Círculo Externo: até três)
		const limite = repetivel ? limiteRepeticoes(doc.system?.description?.value) : null;
		const vezes = jaTem ? ficha.vezesPoder(doc.name) : 0;
		let motivo = null;
		// Aumento de Atributo: "apenas uma vez por patamar para um mesmo atributo"
		const noPatamar = ehAumentoDeAtributo(doc.name) && (ficha.niveisPoder?.(doc.name) ?? []).some((n) => n && patamarDe(n) === patamarDe(nivelPersonagem));
		// poderes que pedem uma escolha de lista (Afinidade Maior: o elemento; Pacto Elemental: o guia)
		const escolha = ehAlmaLivre(doc.name)
			? { titulo: "Classe da Alma Livre", opcoes: classesDaAlmaLivre(dados, ficha).map((nome) => ({ nome })) }
			: escolhaDoPoder(doc.name, projetada);
		const auto = ajusteAutomatico(doc.name, ficha);
		if (ficha.semAumentoFisico && aumentoFisico(doc.name)) motivo = "Pela idade (Velho ou Ancião), você não pode escolher Aumento de Atributo para atributos físicos.";
		else if (noPatamar) motivo = "Você já aumentou este atributo neste patamar.";
		else if (jaTem && !repetivel) motivo = "Você já tem este poder.";
		else if (limite && vezes >= limite) motivo = `Você já escolheu este poder ${vezes} vezes (o máximo é ${limite}).`;
		else if (!r.ok) motivo = `Pré-requisito não atendido: ${r.falhas.join(", ")}.`;
		else if (escolha && !escolha.opcoes.length) motivo = "Não há opção disponível (a ficha já tem todos os elementos).";
		return {
			doc,
			nome: doc.name,
			// Conhecimento Mágico e afins: magias que o poder ensina ao ser escolhido (vagas a mais no nível)
			magias: magiasDoPoder(doc),
			// ditames: as magias que o poder ensina até o nível de classe que está sendo alcançado
			...(doc.magiasPorNivel?.length ? ((e) => ({ magiasConcedidas: e.docs, magiasJaConhecidas: e.conhecidas }))(ensinadas(doc, (x) => x.nivel <= nivelDaClasse)) : {}),
			...(escolha ? { escolhaPoder: { titulo: escolha.titulo, opcoes: escolha.opcoes.map((o) => ({ nome: o.nome, ajuste: o.ajuste ?? null, concede: o.concede ? buscar(o.concede, { avisar: false }) : null })) } } : {}),
			...(auto ? { ajusteAuto: auto.ajuste, notaAuto: auto.nota } : {}),
			preRequisito: req?.texto ?? null,
			avisos: r.avisos,
			disponivel: !motivo,
			motivo,
			repetivel,
			jaTem,
			concede: concessoes.get(normalizar(doc.name)) ?? null
		};
	};
	const ordenar = (a, b) => a.nome.localeCompare(b.nome, "pt-BR");
	// multiclasse: o que a classe nova não dá e o que o assistente não pede
	if (nova) {
		notas.push(`Multiclasse: o 1º nível de ${classe.nome} dá os PV de um nível seguinte e não dá as perícias treinadas nem as proficiências da classe.`);
		if (regra?.devocao?.obrigatoria && !ficha.divindade) notas.push(`${classe.nome}s precisam ser devotos: defina a divindade e os poderes concedidos na ficha.`);
		// as escolhas que o assistente pede (opção e magias) não entram na nota
		const pedidas = new Set(internas.map((i) => i.regra));
		const pedemEscolha = [...habilidades.map((h) => h.nome), ...escolhas.flatMap((e) => e.opcoes.map((o) => o.nome))]
			.filter((n) => {
				const r = regrasPoderesClasse[n];
				return r && [r, ...(r.extras ?? [])].some((x) => x.tipo && !pedidas.has(x));
			});
		if (pedemEscolha.length) notas.push(`Escolhas internas que o assistente não pede (complete na ficha): ${pedemEscolha.join(", ")}.`);
	}

	// poderes da classe básica, da própria classe (variante) e listas extras (ex.: Melhor Amigo do treinador)
	// "Geral": poderes de classe de todas as classes (Aumento de Atributo, um item por atributo)
	const listas = new Set([classeBasica, classe.nome, "Geral", ...(prog.poder?.listas ?? []), ...(prog.poder?.listasPorNivel?.[nivelClasse] ?? [])].map(normalizar));
	const poderesClasse = !ganhaPoder ? [] : dados.poderes
		.filter((p) => p.system?.tipo === "classe" && listas.has(normalizar(p.system?.subtipo)) && selecionavel(p))
		// o "Aumento de Atributo" genérico (sem atributo, sem efeito) fica de fora; com a homebrew, todos ficam
		.filter((p) => !ehAumentoDeAtributo(p.name) || (!aumentoPorPatamar && normalizar(p.name) !== "aumento de atributo"))
		.map((p) => opcao(p)).sort(ordenar);
	const poderesGerais = !ganhaPoder ? [] : dados.poderes
		.filter((p) => ehGeral(p) && selecionavel(p))
		.map((p) => ({ ...opcao(p), grupo: grupoGeral(p) }))
		.sort(ordenar);

	// Alma Livre: um poder da classe escolhida, como se fosse dela com nível de personagem –4
	const almaLivre = ficha.almaLivre ? almaAnotada ?? classeAlmaLivre : null;
	if (ganhaPoder && almaLivre) {
		const listasDe = (nome) => {
			const p = progressaoDe(progressao, nome);
			return [p?.base, nome, ...(p?.poder?.listas ?? [])].filter(Boolean).map(normalizar);
		};
		const daAlma = new Set(listasDe(almaLivre));
		const proprias = new Set([...listas, ...ficha.classes.flatMap((c) => listasDe(c.nome))]);
		// já usou? (o poder comprado leva a marca; os postos à mão contam se só podem ter vindo da Alma Livre)
		const usado = ficha.poderesDeClasse.some((p) => p.almaLivre || (daAlma.has(p.subtipo) && !proprias.has(p.subtipo)));
		if (!usado) {
			const nivelAlma = nivelAlmaLivre(nivelPersonagem);
			const comoDaClasse = {
				...projetada,
				niveisDeClasse: (nome) => Math.max(projetada.niveisDeClasse(nome), daAlma.has(normalizar(nome)) ? nivelAlma : 0)
			};
			const jaNaLista = new Set([...poderesClasse, ...poderesGerais].map((o) => normalizar(o.nome)));
			poderesGerais.push(...dados.poderes
				.filter((p) => p.system?.tipo === "classe" && daAlma.has(normalizar(p.system?.subtipo)) && selecionavel(p)
					&& !ehAumentoDeAtributo(p.name) && !jaNaLista.has(normalizar(p.name)))
				.map((p) => ({ ...opcao(p, comoDaClasse, nivelAlma), grupo: `${PREFIXO_GRUPO}${almaLivre}`, almaLivre }))
				.sort(ordenar));
		}
	}

	// poderes que ensinam magias: quantas magias ainda há para aprender (as vagas do poder não passam
	// disso, senão o nível travaria); null quando as escolas ainda vão ser escolhidas na janela
	if (magias) {
		for (const o of [...poderesClasse, ...poderesGerais]) {
			if (!o.magias) continue;
			const tipos = o.magias.tipos ? [...new Set([...magias.tipos, ...o.magias.tipos])] : magias.tipos;
			const semEscolas = magias.escolas && !magias.escolasFicha.length;
			o.magias = { ...o.magias, livres: semEscolas ? null : magiasDisponiveis(dados, { ...magias, tipos }, ficha).length };
		}
	}

	return {
		classe: classe.nome,
		classeNova: nova ? classe.doc ?? null : null,
		notas,
		fonte: prog.fonte ?? "",
		nivelClasse,
		nivelPersonagem,
		habilidades,
		valores,
		escolhas,
		anotadas,
		internas,
		// habilidades da tabela que não têm item em nenhum compêndio (só aviso: consultar o livro)
		ausentes: entrada.ausentes ?? [],
		magias,
		ganhaPoder,
		poderesClasse,
		// magias que os poderes da ficha ensinam neste nível (ditames): entram sozinhas
		magiasDePoderes,
		poderesGerais,
		// bônus de perícia = metade do nível: sobe nos níveis pares
		bonusPericia: nivelPersonagem % 2 === 0 ? nivelPersonagem / 2 : null,
		avisos
	};
}

/**
 * O que ainda falta escolher (texto para o rodapé), ou null.
 * @param {object} nivel   resultado de montarNivel
 * @param {object} s       { poder: opção escolhida (de poderesClasse/poderesGerais) | null, selecoes: {id: valor} }
 */
export function pendenciaNivel(nivel, { poder = null, selecoes = {}, magias = [], escolas = null, anotacao = "" } = {}) {
	const faltam = [];
	const m = nivel.magias;
	for (const e of (nivel.escolhas ?? []).filter((x) => escolhaAtiva(x, selecoes) && !x.opcional)) if (!e.opcoes.some((o) => o.doc.uuid === selecoes[e.id])) faltam.push(e.titulo);
	// escolhas que não podem repetir a opção (os dois Aumentos de Atributo do patamar: atributos diferentes)
	const porGrupo = new Map();
	for (const e of (nivel.escolhas ?? []).filter((x) => x.distinto && selecoes[x.id])) (porGrupo.get(e.distinto) ?? porGrupo.set(e.distinto, []).get(e.distinto)).push(selecoes[e.id]);
	for (const valores of porGrupo.values()) if (new Set(valores).size < valores.length) faltam.push("atributos diferentes nos dois Aumentos de Atributo");
	if (m) {
		const esc = escolasEfetivas(m, escolas);
		const vagas = vagasEfetivas(m, selecoes, poder);
		// (a ficha pode ter escolas a mais: as dos elementos novos da Afinidade do místico)
		if (m.escolas && esc.length < m.escolas) faltam.push(`${m.escolas} escolas de magia`);
		// sem vaga nenhuma, magia escolhida também é pendência (ex.: sobrou do Conhecimento Mágico trocado)
		else if (vagas.length || magias.length) {
			const r = conferirVagas(vagas, magias);
			if (r.faltam.length) faltam.push(r.faltam.join(", "));
			if (r.sobram) faltam.push(`desmarcar ${r.sobram} magia(s) a mais`);
		}
	}
	for (const a of (nivel.anotadas ?? []).filter((x) => !x.opcional || selecoes[x.id])) if (!a.opcoes.includes(selecoes[a.id])) faltam.push(a.titulo);
	for (const i of internasAtivas(nivel, selecoes, "opcao")) if (!i.opcoes.some((o) => o.valor === selecoes[i.id])) faltam.push(`${i.titulo} (${i.poder})`);
	if (nivel.ganhaPoder && !poder?.disponivel) faltam.push("um poder");
	else if (poder?.disponivel && poder.escolhaPoder && !opcaoDoPoder(poder, anotacao)) faltam.push(`${poder.escolhaPoder.titulo} (${poder.nome})`);
	return faltam.length ? `Escolha: ${faltam.join(", ")}.` : null;
}

/** Opção da lista do poder escolhido que corresponde à anotação (ou null). */
export const opcaoDoPoder = (poder, anotacao) => poder?.escolhaPoder?.opcoes.find((o) => o.nome === String(anotacao ?? "").trim()) ?? null;

/** Magias sem nomes repetidos (a mesma magia escolhida numa vaga e ensinada por um ditame entra uma vez). */
const semRepetir = (lista) => lista.filter((m, i) => lista.findIndex((x) => normalizar(x.name) === normalizar(m.name)) === i);

/** Plano de gravação (aplicar-nivel.js) a partir do nível calculado e das escolhas feitas. */
export function montarPlano(nivel, { classeId, poder = null, anotacao = "", selecoes = {}, magias = [], escolas = null } = {}) {
	// opção escolhida da lista do poder (Afinidade Maior, Pacto Elemental): ajuste e o poder que entra junto
	const opcaoEscolhida = poder?.disponivel ? opcaoDoPoder(poder, anotacao) : null;
	const concedido = [
		...(poder?.disponivel && poder.concede ? [{ doc: poder.concede }] : []),
		...(opcaoEscolhida?.concede ? [{ doc: opcaoEscolhida.concede }] : [])
	];
	const m = nivel.magias;
	// escolhas internas dos poderes (deus da Linhagem Abençoada, magia dela…): ajustes por uuid do poder;
	// mais os ajustes automáticos (habilidades e poder que se ajustam à ficha) e o da opção da lista
	const ajustes = ajustesInternos(nivel, selecoes, magias, poder);
	const juntar = (uuid, a) => { if (a) ajustes[uuid] = { ...(ajustes[uuid] ?? {}), ...a }; };
	for (const h of nivel.habilidades ?? []) if (h.ajuste && h.doc && !h.jaTem) juntar(h.doc.uuid, h.ajuste);
	if (poder?.disponivel) {
		juntar(poder.doc.uuid, poder.ajusteAuto);
		juntar(poder.doc.uuid, opcaoEscolhida?.ajuste);
	}
	return {
		ajustes,
		classe: nivel.classe,
		classeNova: nivel.classeNova,
		atributoMagia: m ? atributoEfetivo(m, selecoes) : null,
		// as escolhidas, as automáticas (Usurpar) e as dos ditames (do poder escolhido e dos que a ficha já tem)
		magias: semRepetir([...magias, ...(m?.automaticas ?? []), ...(nivel.magiasDePoderes ?? []).map((x) => x.doc), ...(poder?.disponivel ? poder.magiasConcedidas ?? [] : [])]),
		// escolas escolhidas agora (personagem sem as escolas gravadas na ficha)
		escolasMagia: m?.escolas && !m.escolasFicha?.length && escolas?.length === m.escolas ? [...escolas] : null,
		classeId,
		nivelPersonagem: nivel.nivelPersonagem,
		nivelClasse: nivel.nivelClasse,
		habilidades: [...nivel.habilidades.filter((h) => h.doc && !h.jaTem).map((h) => ({ doc: h.doc, valor: h.valor, modo: h.modo, corrigir: h.corrigir })), ...concedido],
		escolhidas: (nivel.escolhas ?? []).filter((e) => escolhaAtiva(e, selecoes)).map((e) => e.opcoes.find((o) => o.doc.uuid === selecoes[e.id])?.doc).filter(Boolean),
		anotadas: (nivel.anotadas ?? []).filter((a) => selecoes[a.id]).map((a) => ({ doc: a.doc, texto: `${a.titulo}: ${selecoes[a.id]}` })),
		valores: nivel.valores.filter((v) => v.modo),
		poder: poder?.disponivel ? poder.doc : null,
		// classe da Alma Livre que deu direito ao poder (marca o item: o direito vale um poder só)
		almaLivre: poder?.disponivel ? poder.almaLivre ?? null : null,
		anotacao
	};
}

/* ---------- Magias ---------- */

export const circuloDe = (m) => Number(m?.system?.circulo) || 0;

/** Maior círculo acessível no nível de classe (círculos: {"1": 1, "5": 2, …}). */
function circuloAte(circulos, nivel) {
	let c = 0;
	for (const [n, circ] of Object.entries(circulos ?? {})) if (Number(n) <= nivel) c = Math.max(c, circ);
	return c;
}

/**
 * Regra de magias da classe para esta ficha: a da progressão, ajustada pelas escolhas que a ficha tem
 * (porEscolha, ex.: Feiticeiro aprende só em nível ímpar) e pelos tipos extras de poderes
 * (poderes-classe.json → tiposMagiaExtras, ex.: Linhagem Abençoada dá magias divinas).
 */
export function regraMagias(prog, ficha, regrasPoderesClasse = {}) {
	const m = prog?.magias;
	if (!m) return null;
	let r = { tipo: m.tipo, circulos: m.circulos, aprende: m.aprende ?? "todo", escolas: m.escolas ?? 0, extraPorCirculo: 0, todas: !!m.todas };
	for (const [poder, ajuste] of Object.entries(m.porEscolha ?? {})) if (ficha.temPoder(poder)) r = { ...r, ...ajuste };
	const tipos = new Set([m.tipo, "uni"]);
	for (const [poder, regra] of Object.entries(regrasPoderesClasse)) {
		if (regra?.tiposMagiaExtras && ficha.temPoder(poder)) regra.tiposMagiaExtras.forEach((t) => tipos.add(t));
	}
	return { ...r, tipos: [...tipos] };
}

/**
 * Magias que o nível concede: vagas ({ate: círculo máximo} ou {circulo: exato}), círculo acessível e escolas.
 * Null se a classe não conjura. Vagas vazias = nível sem magia nova (ex.: bardo em nível ímpar).
 */
export function magiasDoNivel(prog, ficha, nivelClasse, regrasPoderesClasse = {}, { classe = null, inicial = null } = {}) {
	const r = regraMagias(prog, ficha, regrasPoderesClasse);
	if (!r) return null;
	const circulo = circuloAte(r.circulos, nivelClasse);
	const circuloNovo = r.circulos?.[nivelClasse] ?? null;
	const qtd = r.todas ? 0 : r.aprende === "todo" ? 1
		: r.aprende === "par" ? (nivelClasse % 2 === 0 ? 1 : 0)
			: r.aprende === "impar" ? (nivelClasse % 2 === 1 && nivelClasse >= 3 ? 1 : 0) : 0;
	// 1º nível de uma classe nova (multiclasse): as magias iniciais da classe
	const vagas = Array.from({ length: inicial !== null && !r.todas ? inicial : qtd }, () => ({ ate: circulo }));
	if (circuloNovo && r.extraPorCirculo) for (let i = 0; i < r.extraPorCirculo; i++) vagas.push({ circulo: circuloNovo, motivo: "círculo novo" });
	return {
		tipo: r.tipo,
		tipos: r.tipos,
		circulo,
		circuloNovo,
		escolas: r.escolas,
		escolasFicha: comEscolasDaAfinidade(prog, ficha, classe ? ficha.escolasDe(classe) : ficha.escolasMagia ?? []),
		dicaEscolas: prog.magias?.dicaEscolas ?? null,
		aprende: r.aprende,
		todas: r.todas,
		vagas
	};
}

/**
 * Escolas gravadas na ficha, com as dos elementos da Afinidade do místico ("escolasAfinidade" na progressão):
 * a Afinidade Expandida e a Maior dão acesso à escola do novo elemento. Sem escolas gravadas, nada muda
 * (as escolas ainda vão ser escolhidas na janela).
 */
function comEscolasDaAfinidade(prog, ficha, gravadas) {
	if (!prog.magias?.escolasAfinidade || !gravadas.length) return gravadas;
	return [...new Set([...gravadas, ...escolasDaAfinidade(ficha)])];
}

/** Escolas que valem: as gravadas na ficha ou, se não houver, as escolhidas agora na janela. */
export function escolasEfetivas(m, escolhidas = null) {
	if (!m?.escolas) return [];
	return m.escolasFicha?.length ? m.escolasFicha : (escolhidas ?? []);
}

/** Magias que podem ser aprendidas neste nível (tipo, círculo, escolas; sem as que a ficha já tem). */
export function magiasDisponiveis(dados, m, ficha, escolhidas = null) {
	if (!m) return [];
	const esc = escolasEfetivas(m, escolhidas);
	return dados.magias
		.filter((x) => m.tipos.includes(x.system?.tipo) && circuloDe(x) >= 1 && circuloDe(x) <= m.circulo)
		.filter((x) => !m.escolas || esc.includes(x.system?.escola))
		.filter((x) => !ficha.magias.has(normalizar(x.name)))
		.sort((a, b) => circuloDe(a) - circuloDe(b) || a.name.localeCompare(b.name, "pt-BR"));
}

const textoVaga = (v) => `${v.titulo ? `1 ${v.titulo.charAt(0).toLowerCase()}${v.titulo.slice(1)}` : v.circulo ? `1 magia de ${v.circulo}º círculo` : `1 magia de até ${v.ate}º círculo`}${v.motivo ? ` (${v.motivo})` : ""}`;

/** A magia cabe na vaga? (círculo exato ou até o círculo, e o tipo, se a vaga restringir) */
const cabe = (v, mag) => (v.circulo ? v.circulo === circuloDe(mag) : circuloDe(mag) <= v.ate) && (!v.tipos || v.tipos.includes(mag.system?.tipo))
	&& (!v.escolasVaga || v.escolasVaga.includes(mag.system?.escola));

/**
 * Distribui as magias escolhidas nas vagas. Emparelhamento máximo (caminhos aumentantes): uma magia
 * arcana não ocupa a única vaga em que caberia a divina escolhida pelo Aumentar Repertório.
 * @returns {{ok: boolean, faltam: string[], sobram: number}}
 */
export function conferirVagas(vagas, magias) {
	const donoDaVaga = new Array(vagas.length).fill(-1);
	const tentar = (i, vistas) => {
		for (let j = 0; j < vagas.length; j++) {
			if (vistas.has(j) || !cabe(vagas[j], magias[i])) continue;
			vistas.add(j);
			if (donoDaVaga[j] < 0 || tentar(donoDaVaga[j], vistas)) { donoDaVaga[j] = i; return true; }
		}
		return false;
	};
	let usadas = 0;
	for (let i = 0; i < magias.length; i++) if (tentar(i, new Set())) usadas++;
	const livres = vagas.filter((_, j) => donoDaVaga[j] < 0);
	return { ok: !livres.length && usadas === magias.length, faltam: livres.map(textoVaga), sobram: magias.length - usadas, atribuicao: donoDaVaga };
}

/* ---------- Multiclasse ---------- */

/** Escolhas de 1º nível de classes.json no formato da progressão (Caminho do Arcanista, Linhagem…). */
function escolhasDeClasse(regra) {
	const lista = regra?.escolhas ?? [];
	return lista.map((e) => {
		// a escolha "somenteSub" só aparece quando a opção que a pede (subescolha) foi escolhida
		const pai = lista.find((x) => x.opcoes.some((o) => o.subescolha === e.id));
		const opcaoPai = pai?.opcoes.find((o) => o.subescolha === e.id);
		return {
			id: e.id,
			titulo: e.titulo,
			opcoes: e.opcoes.map((o) => o.poder),
			conjuracao: Object.fromEntries(e.opcoes.filter((o) => o.conjuracao).map((o) => [o.poder, o.conjuracao])),
			requer: e.somenteSub && pai ? { id: pai.id, opcao: opcaoPai.poder } : null
		};
	});
}

/**
 * Escolhas internas valendo: as das habilidades fixas e as da opção escolhida (numa escolha que vale).
 * @param {"opcao"|"magias"|null} [tipo]
 */
export function internasAtivas(nivel, selecoes = {}, tipo = null) {
	return (nivel.internas ?? []).filter((i) => {
		if (tipo && i.tipo !== tipo) return false;
		if (!i.requer) return true;
		const e = (nivel.escolhas ?? []).find((x) => x.id === i.requer.id);
		return !!e && escolhaAtiva(e, selecoes) && selecoes[i.requer.id] === i.requer.uuid;
	});
}

/**
 * O que as escolhas internas mudam nos poderes (o mesmo formato dos ajustes do construtor, aplicar.js):
 * { [uuid do poder]: { anotacao, resistencia/valor, imunidade, bonusPericias/bonus, nomesMagias } }.
 * A magia de uma vaga interna é a que o emparelhamento das vagas pôs nela.
 */
export function ajustesInternos(nivel, selecoes = {}, magias = [], poder = null) {
	const out = {};
	const ajustar = (uuid, dados, texto) => {
		const a = (out[uuid] ??= {});
		Object.assign(a, dados);
		if (texto) a.anotacao = a.anotacao ? `${a.anotacao}; ${texto}` : texto;
	};
	for (const i of internasAtivas(nivel, selecoes, "opcao")) {
		const o = i.opcoes.find((x) => x.valor === selecoes[i.id]);
		if (!o) continue;
		const r = i.regra;
		const dados = r.efeito === "nenhum" ? {}
			: r.efeito === "imunidade" ? { imunidade: o.valor }
				: r.efeito === "pericia" ? { bonusPericias: [o.valor], bonus: r.valor }
					: { resistencia: o.valor, valor: r.valor };
		// Afinidade Expandida: treinado na perícia do segundo elemento
		if (r.treinaPericiaDoElemento && ELEMENTOS[elementoPorDano(o.valor)]) dados.treinar = [ELEMENTOS[elementoPorDano(o.valor)].pericia];
		ajustar(i.doc.uuid, dados, `${i.titulo.replace(/\s*\(.*\)\s*$/, "")}: ${o.nome}`);
	}
	if (nivel.magias && magias.length) {
		const vagas = vagasEfetivas(nivel.magias, selecoes, poder);
		const { atribuicao } = conferirVagas(vagas, magias);
		const porPoder = new Map();
		vagas.forEach((v, j) => {
			if (!v.interna || atribuicao[j] < 0) return;
			const lista = porPoder.get(v.interna.uuid) ?? porPoder.set(v.interna.uuid, []).get(v.interna.uuid);
			lista.push(magias[atribuicao[j]].name);
		});
		for (const [uuid, nomes] of porPoder) ajustar(uuid, { nomesMagias: nomes }, `Magia: ${nomes.join(", ")}`);
	}
	return out;
}

/** A escolha está valendo? (as que dependem de outra só valem com a opção certa escolhida) */
export function escolhaAtiva(e, selecoes = {}) {
	return !e.requer || selecoes[e.requer.id] === e.requer.uuid;
}

/**
 * Vagas de magia com as magias a mais da escolha feita agora (ex.: Mago começa com 4, não 3) e as do
 * poder escolhido (ex.: Conhecimento Mágico, duas magias de qualquer círculo que possa lançar).
 */
export function vagasEfetivas(m, selecoes = {}, poder = null) {
	if (!m) return [];
	const escolhidas = Object.entries(m.porEscolha ?? {}).filter(([u]) => Object.values(selecoes).includes(u)).map(([, x]) => x);
	const extra = escolhidas.reduce((n, x) => n + (x.extra ?? 0), 0);
	// a Linhagem escolhida agora pode abrir outros tipos (Abençoada: divinas) para as vagas da classe
	const tiposClasse = [...new Set([...m.tipos, ...escolhidas.flatMap((x) => x.tipos ?? [])])];
	// vagas das escolhas internas (magia da Linhagem): das habilidades fixas e da opção escolhida
	const internas = [...(m.vagasFixas ?? []), ...escolhidas.flatMap((x) => x.vagas ?? [])].map((v) => ({ ...v, tipos: v.tipos ?? tiposClasse }));
	// classe que já aprende todas as magias (Usurpar) não tem o que aprender com o poder
	const doPoder = poder?.disponivel && m.circulo && !m.todas ? poder.magias : null;
	// cada vaga diz os tipos que aceita: os da classe, ou os do poder (Aumentar Repertório: arcanas ou divinas)
	const tiposPoder = doPoder?.tipos ? [...new Set([...tiposClasse, ...doPoder.tipos])] : tiposClasse;
	const daClasse = [
		...m.vagas.map((v) => ({ ...v, tipos: tiposClasse })),
		...Array.from({ length: m.vagas.length ? extra : 0 }, () => ({ ate: m.circulo, tipos: tiposClasse })),
		...internas
	];
	// o poder pode ser escolhido sempre, mas só abre as vagas que ainda dá para preencher
	const qtdPoder = doPoder ? (doPoder.livres == null ? doPoder.qtd : Math.min(doPoder.qtd, Math.max(0, doPoder.livres - daClasse.length))) : 0;
	return [...daClasse, ...Array.from({ length: qtdPoder }, () => ({ ate: m.circulo, motivo: poder.nome, tipos: tiposPoder }))];
}

/** Tipos de magia aceitos por alguma das vagas (para montar a lista de magias do nível). */
export const tiposDasVagas = (m, vagas) => [...new Set([...(m?.tipos ?? []), ...vagas.flatMap((v) => v.tipos ?? [])])];

const POR_EXTENSO = { uma: 1, duas: 2, tres: 3, quatro: 4 };
/**
 * Magias que um poder ensina ao ser escolhido: "Você aprende duas magias de qualquer círculo que possa
 * lançar" (Conhecimento Mágico, Aumentar Repertório). {qtd, tipos} ou null; tipos só quando o texto
 * libera outros tipos ("podem ser arcanas ou divinas").
 */
export function magiasDoPoder(doc) {
	const texto = normalizar(String(doc?.system?.description?.value ?? "").replace(/<[^>]+>/g, " "));
	const m = /voce aprende (uma|duas|tres|quatro) magias? de qualquer circulo que (?:possa|pode) lancar/.exec(texto);
	if (!m) return null;
	return { qtd: POR_EXTENSO[m[1]], tipos: /podem ser arcanas ou divinas/.test(texto) ? ["arc", "div", "uni"] : null };
}

/** Atributo-chave das magias: o da escolha feita agora (Caminho), senão o da classe. */
export function atributoEfetivo(m, selecoes = {}) {
	const escolhido = Object.entries(m?.porEscolha ?? {}).find(([u, x]) => x.atributo && Object.values(selecoes).includes(u));
	return escolhido?.[1].atributo ?? m?.atributo ?? null;
}

/**
 * Classes que o personagem pode subir: as que já tem e as novas (multiclasse), com o motivo de bloqueio.
 * Não se pode ter ao mesmo tempo uma classe básica e uma variante dela.
 */
export function classesParaSubir(dados, progressao, ficha, variantes = {}) {
	const basica = (n) => normalizar(variantes[n] ?? n);
	const tidas = new Set(ficha.classes.map((c) => normalizar(c.nome)));
	const vistas = new Set();
	const novas = [];
	for (const doc of dados.classes) {
		const k = normalizar(doc.name);
		if (tidas.has(k) || vistas.has(k) || !progressaoDe(progressao, doc.name)) continue;
		vistas.add(k);
		const b = basica(doc.name);
		const conflito = ficha.classes.find((c) => basica(c.nome) === b && (normalizar(c.nome) === b || k === b));
		novas.push({
			nome: doc.name, doc,
			bloqueio: conflito ? `Não é possível ter ${doc.name} e ${conflito.nome}: uma é variante da outra.` : null
		});
	}
	novas.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
	return { existentes: ficha.classes.filter((c) => progressaoDe(progressao, c.nome)), semProgressao: ficha.classes.filter((c) => !progressaoDe(progressao, c.nome)), novas };
}
