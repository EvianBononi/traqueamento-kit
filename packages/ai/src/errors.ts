/** Erros da biblioteca de IA: código estável + mensagem fixa em português (sem detalhes internos). */
export const AI_ERROR_MESSAGES = {
  url_invalida: 'Endereço inválido. Use um endereço completo começando com https://.',
  endereco_bloqueado: 'Este endereço não pode ser lido. Use o endereço público da página.',
  muitos_redirecionamentos: 'A página redireciona vezes demais.',
  tempo_esgotado: 'A página demorou demais para responder.',
  pagina_grande: 'A página é grande demais para ser lida.',
  nao_html: 'O endereço não é uma página da web.',
  falha_acesso: 'Não foi possível abrir a página.',
  ia_chave_invalida: 'A chave da IA foi recusada. Confira a chave colada no painel.',
  ia_limite: 'A IA está recebendo pedidos demais agora. Tente de novo em alguns minutos.',
  ia_indisponivel: 'A IA não respondeu agora. Tente de novo em alguns minutos.',
  ia_recusou: 'A IA não quis analisar esta página.',
  ia_resposta_invalida: 'A IA respondeu num formato inesperado. Tente de novo.',
  entrada_invalida: 'Dados da análise inválidos.',
  gtm_invalido: 'O arquivo não parece uma exportação do Google Tag Manager.',
  gtm_id_invalido: 'Código do GTM inválido. Use o formato GTM-XXXXXXX.',
  gtm_nao_encontrado: 'Contêiner do GTM não encontrado ou não publicado.',
} as const;

export type AiErrorCode = keyof typeof AI_ERROR_MESSAGES;

export class AiError extends Error {
  readonly code: AiErrorCode;
  constructor(code: AiErrorCode) {
    super(AI_ERROR_MESSAGES[code]);
    this.name = 'AiError';
    this.code = code;
  }
}
