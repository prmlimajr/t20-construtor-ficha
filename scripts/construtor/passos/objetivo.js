/**
 * Passo "Objetivo Heroico" do construtor (regra opcional, Tormenta20 cap. 4).
 * Opcional para o jogador: sem tipo escolhido, não há pendência e nada vai para a ficha.
 */
import { OBJETIVOS, OBJETIVO_POR_ID } from "../../objetivos.js";

export const passo = {
	id: "objetivo",

	/** Instâncias do passo na barra lateral (vazio quando o passo não aparece). m = ModeloConstrutor. */
	passos(m) {
		return m.usarObjetivos ? [{ id: "objetivo", titulo: "Objetivo Heroico", dica: "Opcional: um objetivo grandioso e específico que marca a vida do personagem." }] : [];
	},

	/** Pendência do passo (texto) ou null se estiver completo. this = ModeloConstrutor. */
	pendencia(passo) {
		const o = this.estado.objetivo;
		if (OBJETIVO_POR_ID[o?.tipo] && !String(o.detalhe ?? "").trim()) {
			return "Descreva seu objetivo heroico (ou desista do objetivo).";
		}
		return null;
	},

	/** Dados do template do passo. this = janela (ConstrutorFicha). */
	contexto(passo) {
		return this.ctxObjetivo();
	}
};

/** Tela deste passo: os métodos de instância entram na janela (ConstrutorFicha); os estáticos são ações. */
export class Tela {
	/** Lista dos sete tipos à esquerda; à direita, o tipo em foco, o botão de escolher/desistir e o texto do jogador. */
	ctxObjetivo() {
		const o = this.estado.objetivo ?? {};
		const escolhido = OBJETIVO_POR_ID[o.tipo] ?? null;
		if (!OBJETIVO_POR_ID[this.focoObjetivo]) this.focoObjetivo = escolhido?.id ?? "";
		const cards = OBJETIVOS.map((def) => ({
			id: def.id, nome: def.nome, resumo: def.resumo,
			selecionado: def.id === escolhido?.id,
			foco: def.id === this.focoObjetivo
		}));
		const def = OBJETIVO_POR_ID[this.focoObjetivo];
		const info = def ? {
			id: def.id, nome: def.nome,
			descricao: def.descricao,
			beneficio: def.beneficio,
			penalidade: def.penalidade,
			conclusao: def.conclusao,
			automacao: def.automacao,
			escolhido: def.id === escolhido?.id,
			outroEscolhido: escolhido && def.id !== escolhido.id ? escolhido.nome : null,
			detalhe: o.detalhe ?? "",
			semDetalhe: !String(o.detalhe ?? "").trim()
		} : null;
		return { cards, info, escolhidoNome: escolhido?.nome ?? "" };
	}

	/* Ações do passo (ApplicationV2 chama com this = janela). */

	/** Mostra o tipo clicado no painel lateral (não escolhe). */
	static focarObjetivo(event, target) {
		this.focoObjetivo = target.dataset.valor;
		this.render();
	}

	/** Escolhe o tipo em foco, ou desiste dele se já for o escolhido. O texto do jogador é mantido. */
	static escolherObjetivo(event, target) {
		const id = target.dataset.valor;
		this.focoObjetivo = id;
		this.definirCampo("objetivo.tipo", this.estado.objetivo?.tipo === id ? "" : id);
	}
}
