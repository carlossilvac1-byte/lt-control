const CONSTRAINTS: Record<string, string> = {
  projects_code_uq: 'Já existe um projeto com este código.',
  companies_name_uq: 'Já existe uma empresa com este nome.',
  companies_tax_uq: 'Já existe uma empresa com este CNPJ.',
  companies_tax_id_check: 'O CNPJ deve ter 14 números.',
  lots_code_uq: 'Já existe um lote com este código neste projeto.',
  config_options_domain_code_key: 'Já existe um item com este nome nesta lista.',
  locations_code_uq: 'Já existe um local com este código nesse endereço.',
  volume_labels_code_uq: 'Esta etiqueta já foi recebida neste projeto.',
  reservation_one_active: 'Este volume acabou de ser reservado para outra torre. Atualize e tente de novo.',
  shipment_item_one_active: 'Este volume já está em outra ordem de expedição.',
  projects_dates: 'O término previsto não pode ser anterior ao início previsto.',
};
const AUTH: Record<string, string> = {
  invalid_credentials: 'E-mail ou senha incorretos.',
  email_not_confirmed: 'Confirme o seu e-mail pelo link enviado antes de entrar.',
  user_already_exists: 'Este e-mail já possui cadastro. Entre ou recupere a senha.',
  weak_password: 'Senha fraca. Use pelo menos 8 caracteres, com letras e números.',
  same_password: 'A nova senha deve ser diferente da atual.',
  over_email_send_rate_limit: 'Muitos e-mails enviados em pouco tempo. Aguarde alguns minutos.',
  over_request_rate_limit: 'Muitas tentativas. Aguarde alguns minutos.',
};

/** Converte qualquer erro em uma mensagem que o operador entenda. */
export function message(e: unknown): string {
  const err = e as { message?: string; code?: string; details?: string } | null;
  const text = `${err?.message ?? ''} ${err?.details ?? ''}`;
  if (err?.code && AUTH[err.code]) return AUTH[err.code];
  for (const [k, v] of Object.entries(CONSTRAINTS)) if (text.includes(k)) return v;
  if (/fetch|network|load failed/i.test(text)) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
  if (err?.code === '42501' && /permission denied|row-level/i.test(text)) return 'Seu perfil não permite esta operação.';
  if (err?.code === '23503') return 'Este registro está em uso e não pode ser excluído.';
  if (err?.code === 'P0001' || err?.code === '42501') return err.message!;
  console.error(e);
  return `Não foi possível concluir a operação. ${err?.message ?? ''}`.trim();
}
