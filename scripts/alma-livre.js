/**
 * Alma Livre (Heróis de Arton): "Escolha uma classe. Você pode escolher um poder dessa classe como se
 * pertencesse a ela (para efeitos de nível na classe desse poder, considere seu nível de personagem –4)."
 * A classe fica anotada na descrição do poder ("Escolha (5º nível): Guerreiro"), pela subida de nível, ou
 * no nome ("Alma Livre (Guerreiro)"). Funções puras, sem Foundry.
 */
import { normalizar } from "./regras.js";

export const ALMA_LIVRE = "Alma Livre";
/** Id da escolha da classe no passo Nível (ficha com o poder e sem a classe anotada). */
export const ID_ALMA_LIVRE = "almaLivreClasse";
export const PREFIXO_GRUPO = `${ALMA_LIVRE}: `;

export const ehAlmaLivre = (nome) => /^alma livre\b/.test(normalizar(nome));
/** Nível de classe que vale para os pré-requisitos dos poderes da classe escolhida. */
export const nivelAlmaLivre = (nivelPersonagem) => Math.max(0, nivelPersonagem - 4);

/** Classes que podem ser escolhidas: as que têm poderes de classe, menos as que o personagem já tem. */
export function classesDaAlmaLivre(dados, ficha) {
	const comPoder = new Set(dados.poderes.filter((p) => p.system?.tipo === "classe").map((p) => normalizar(p.system.subtipo)));
	const tem = new Set(ficha.classes.map((c) => normalizar(c.nome)));
	return [...new Set((dados.classes ?? []).map((c) => c.name))]
		.filter((n) => comPoder.has(normalizar(n)) && !tem.has(normalizar(n)))
		.sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Classe anotada no poder da ficha (o nome mais longo que aparece na anotação), ou null. */
export function classeAnotada(dados, textos) {
	const t = ` ${normalizar((textos ?? []).join(" ; ")).replace(/[^a-z0-9]+/g, " ")} `;
	return [...new Set((dados.classes ?? []).map((c) => c.name))]
		.filter((n) => t.includes(` ${normalizar(n)} `))
		.sort((a, b) => b.length - a.length)[0] ?? null;
}
