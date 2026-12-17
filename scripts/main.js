/**
 * T20 — Construtor de Ficha
 *
 * Wizard passo a passo para criar personagens de nível 1 de Tormenta20:
 * raça → atributos → classe → magias → perícias → origem → devoção → equipamento → dinheiro.
 *
 * - Abre sozinho ao criar um ator do tipo "personagem" (configurável).
 * - Botão "Criar personagem (wizard)" no diretório de Atores.
 * - Botão "Construtor" no cabeçalho da ficha para retomar um rascunho.
 * - Botão "Subir de nível" no cabeçalho da ficha de personagens já criados (configurável).
 */
import { MODULE_ID } from "./regras.js";
import { ConstrutorFicha, TEMPLATES_PASSOS } from "./wizard.js";
import { invalidarDados, carregarDados } from "./dados.js";
import { CONTEUDOS_SUPLEMENTO, SUPLEMENTO_ID } from "./suplementos.js";
import { abrirSubirNivel, TEMPLATES_NIVEL } from "./subir-nivel.js";
import { TEMPLATES_BUILDS } from "./builds/planejador.js";

const L = (k) => game.i18n.localize(`T20CF.${k}`);

/* ---------------- Configurações ---------------- */

function registrarConfiguracoes() {
	const s = (chave, extra) => game.settings.register(MODULE_ID, chave, {
		name: `T20CF.Config.${chave}.Nome`,
		hint: `T20CF.Config.${chave}.Dica`,
		scope: "world",
		config: true,
		...extra
	});
	s("abrirAoCriar", { type: Boolean, default: true });
	s("modoPontos", { type: Boolean, default: true });
	s("modoRolagem", { type: Boolean, default: true });
	s("modoFixo", { type: Boolean, default: true });
	s("atributosVariados", { type: Boolean, default: false });
	s("atributosClassicaEmOrdem", { type: Boolean, default: false });
	s("complicacoes", { type: Boolean, default: false });
	s("idadesVariadas", { type: Boolean, default: false });
	s("objetivosHeroicos", { type: Boolean, default: false });
	s("origemDupla", { type: Boolean, default: false });
	s("subirNivel", { type: Boolean, default: true });
	s("aumentoAtributoPatamar", { type: Boolean, default: false });
	s("aumentoAtributoPatamarQtd", {
		type: Number, default: 2,
		range: { min: 1, max: 2, step: 1 }
	});
	s("beneficiosOrigemDupla", {
		type: Number, default: 1,
		range: { min: 1, max: 2, step: 1 }
	});

	// Suplementos de Arton: chave geral (desligada por padrão) e uma por tipo de conteúdo.
	// Mudar qualquer uma descarta os dados carregados; o próximo construtor aberto relê tudo.
	const recarregar = () => invalidarDados();
	s("suplementos", { type: Boolean, default: false, onChange: recarregar });
	for (const chave of CONTEUDOS_SUPLEMENTO) s(`sup${chave}`, { type: Boolean, default: true, onChange: recarregar });
}

/* ---------------- Abertura ---------------- */

export function abrirConstrutor(actor) {
	const existente = foundry.applications.instances.get(`t20cf-${actor.id}`);
	if (existente) {
		existente.render({ force: true });
		existente.bringToFront?.();
		return existente;
	}
	return new ConstrutorFicha(actor).render({ force: true });
}

async function criarPersonagem() {
	if (!game.user.can("ACTOR_CREATE")) {
		return ui.notifications.warn(L("SemPermissao"));
	}
	await Actor.implementation.create(
		{ name: L("NovoPersonagem"), type: "character" },
		{ renderSheet: false, [MODULE_ID]: { abrir: true } }
	);
}

function jaConstruido(actor) {
	return actor.items.some((i) => i.type === "race" || i.type === "classe");
}

/* ---------------- Supressão do diálogo de raça do sistema ---------------- */

/**
 * Ao adicionar uma raça, o sistema abre o diálogo "Atributos Dinâmicos" e importa
 * os poderes raciais. Quando a raça vem do construtor (flag), o construtor já fez
 * essas escolhas, então pulamos esse fluxo.
 */
function envolverRacaDoSistema() {
	const proto = CONFIG.Item.documentClass?.prototype;
	if (!proto || typeof proto._onCreateOwnedRace !== "function") {
		console.warn(`${MODULE_ID} | _onCreateOwnedRace não encontrado — o sistema pode abrir o diálogo de atributos da raça ao finalizar.`);
		return;
	}
	const original = proto._onCreateOwnedRace;
	proto._onCreateOwnedRace = async function (...args) {
		if (this.flags?.[MODULE_ID]?.construtor) return {};
		return original.apply(this, args);
	};
}

/* ---------------- Atributo do ataque trocado por efeito (Gladiomancia) ---------------- */

/**
 * Em armas leves ou ágeis com o atributo do ataque em "Padrão", o sistema troca o atributo da perícia
 * por Destreza quando há Acuidade (ou a regra de armas leves) e Des > For — mesmo que um efeito tenha
 * trocado o atributo da perícia (Gladiomancia: Luta com Inteligência). Quando a perícia usa um atributo
 * que não é For nem Des, o ataque fica com o melhor entre esse atributo e o que o sistema escolheu.
 */
function envolverAtaqueDoSistema() {
	const proto = CONFIG.Item.documentClass?.prototype;
	if (!proto || typeof proto.getAttackToHit !== "function") {
		console.warn(`${MODULE_ID} | getAttackToHit não encontrado — o ataque não considera atributos trocados por efeitos (Gladiomancia).`);
		return;
	}
	const original = proto.getAttackToHit;
	proto.getAttackToHit = function (...args) {
		const resultado = original.apply(this, args);
		try {
			const roll = this.system?.rolls?.find((r) => r.type === "ataque");
			const [pericia, atributoDaArma] = roll?.parts?.[1] ?? [];
			const skill = this.actor?.system?.pericias?.[pericia];
			if (resultado?.rollData && skill && !atributoDaArma && !["for", "des"].includes(skill.atributo)) {
				resultado.rollData.skill = Math.max(Number(resultado.rollData.skill) || 0, Number(skill.value) || 0);
			}
		} catch (err) {
			console.warn(`${MODULE_ID} | ajuste do atributo do ataque falhou:`, err);
		}
		return resultado;
	};
}

/* ---------------- Hooks ---------------- */

Hooks.once("init", () => {
	registrarConfiguracoes();
	foundry.applications.handlebars.loadTemplates([...TEMPLATES_PASSOS, ...TEMPLATES_NIVEL, ...TEMPLATES_BUILDS]);
});

// Pré-carregamento: alguns segundos depois de o mundo abrir, carrega os compêndios em segundo
// plano para que a primeira abertura do construtor já encontre tudo pronto. Só para quem pode
// criar personagens.
Hooks.once("ready", () => {
	if (!game.user.can("ACTOR_CREATE")) return;
	setTimeout(() => {
		carregarDados().catch((err) => console.warn(`${MODULE_ID} | pré-carregamento falhou (o construtor tenta de novo ao abrir):`, err));
	}, 5000);
});

// Aviso ao mestre: integração ligada, mas o módulo Suplementos de Arton não está ativo
Hooks.once("ready", () => {
	if (!game.user.isGM || !game.settings.get(MODULE_ID, "suplementos")) return;
	if (!game.modules.get(SUPLEMENTO_ID)?.active) {
		ui.notifications.warn(L("SuplementoInativo"));
	}
});

Hooks.once("setup", () => {
	envolverRacaDoSistema();
	envolverAtaqueDoSistema();
	game.modules.get(MODULE_ID).api = { abrir: abrirConstrutor, criarPersonagem, subirNivel: abrirSubirNivel };
});

Hooks.on("createActor", (actor, options, userId) => {
	if (userId !== game.userId || actor.type !== "character") return;
	const forcado = options?.[MODULE_ID]?.abrir;
	if (!forcado) {
		if (!game.settings.get(MODULE_ID, "abrirAoCriar")) return;
		// não abre para atores importados de compêndio, duplicados ou já montados
		if (actor._stats?.compendiumSource || actor._stats?.duplicateSource || options?.fromCompendium) return;
	}
	if (jaConstruido(actor)) return;
	abrirConstrutor(actor);
});

Hooks.on("renderActorDirectory", (app, html) => {
	const root = html instanceof HTMLElement ? html : html?.[0];
	if (!root || root.querySelector(".t20cf-criar")) return;
	if (!game.user.can("ACTOR_CREATE")) return;
	const destino = root.querySelector(".header-actions") ?? root.querySelector(".directory-header");
	if (!destino) return;
	const botao = document.createElement("button");
	botao.type = "button";
	botao.className = "t20cf-criar";
	botao.innerHTML = `<i class="fa-solid fa-hat-wizard"></i> ${L("CriarPersonagem")}`;
	botao.addEventListener("click", (ev) => {
		ev.preventDefault();
		criarPersonagem();
	});
	destino.append(botao);
});

/** "Subir de nível": personagem já criado, configuração ligada; mestre ou dono do personagem. */
function mostraSubirNivel(actor) {
	return actor?.type === "character" && actor.isOwner && jaConstruido(actor) && game.settings.get(MODULE_ID, "subirNivel");
}

/* Ficha do sistema (ApplicationV1): botões no cabeçalho */
Hooks.on("getActorSheetHeaderButtons", (sheet, buttons) => {
	const actor = sheet.actor;
	if (mostraSubirNivel(actor)) {
		buttons.unshift({
			label: L("SubirNivel"),
			class: "t20cf-subir-nivel",
			icon: "fa-solid fa-angles-up",
			onclick: () => abrirSubirNivel(actor)
		});
	}
	if (!actor || actor.type !== "character" || !actor.isOwner || jaConstruido(actor)) return;
	buttons.unshift({
		label: L("Construtor"),
		class: "t20cf-abrir",
		icon: "fa-solid fa-hat-wizard",
		onclick: () => abrirConstrutor(actor)
	});
});

/*
 * Botão "+" ao lado da classe e nível na ficha do sistema: por padrão abre o compêndio de classes
 * (para arrastar a classe e subir de nível). Com "Subir de nível" ligado, abre a janela do construtor;
 * a janela tem um botão para abrir o compêndio (multiclasse). O hook de render roda depois de o sistema
 * ligar os handlers, então dá para trocar o dele pelo nosso.
 */
Hooks.on("renderActorSheet", (sheet, html) => {
	const actor = sheet.actor;
	if (!mostraSubirNivel(actor) || !sheet.isEditable) return;
	const root = html instanceof HTMLElement ? html : html?.[0];
	const mais = root?.querySelector(".char-class .class-config.add-classe");
	if (!mais) return;
	// o sistema liga o clique com jQuery (html.find(...).click): remove o dele
	globalThis.jQuery?.(mais).off("click");
	mais.title = L("SubirNivel");
	mais.addEventListener("click", (ev) => {
		ev.preventDefault();
		ev.stopPropagation();
		abrirSubirNivel(actor);
	});
});

/**
 * Idades Variadas (Maduro, Velho, Ancião): a criação só termina ao subir os níveis extras da idade. Se ela
 * ficou pela metade (a página recarregou, por exemplo), abrir a ficha reabre o assistente de subir de nível.
 */
function retomarCriacao(actor) {
	const alvo = Number(actor?.getFlag?.(MODULE_ID, "criacaoAteNivel")) || 0;
	if (!alvo || actor.type !== "character" || !actor.isOwner) return;
	const nivel = actor.items.filter((i) => i.type === "classe").reduce((s, c) => s + (Number(c.system?.niveis) || 0), 0);
	if (nivel >= alvo || foundry.applications.instances?.get(`t20cf-nivel-${actor.id}`)) return;
	ui.notifications.info(`${actor.name} ainda está em criação: suba até o ${alvo}º nível para concluir.`);
	abrirSubirNivel(actor);
}
Hooks.on("renderActorSheet", (sheet) => retomarCriacao(sheet.actor));
Hooks.on("renderActorSheetV2", (sheet) => retomarCriacao(sheet.document));

/* Caso a ficha seja ApplicationV2 numa versão futura do sistema */
Hooks.on("getHeaderControlsActorSheetV2", (sheet, controls) => {
	const actor = sheet.document;
	if (mostraSubirNivel(actor)) {
		controls.unshift({
			label: L("SubirNivel"),
			icon: "fa-solid fa-angles-up",
			action: "t20cfSubirNivel",
			onClick: () => abrirSubirNivel(actor)
		});
	}
	if (!actor || actor.type !== "character" || !actor.isOwner || jaConstruido(actor)) return;
	controls.unshift({
		label: L("Construtor"),
		icon: "fa-solid fa-hat-wizard",
		action: "t20cfAbrir",
		onClick: () => abrirConstrutor(actor)
	});
});
