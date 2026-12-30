# LT Control: diagnóstico, arquitetura e regras

## 1. Diagnóstico do sistema anterior

| Área | Como funcionava | Decisão |
|---|---|---|
| Base técnica: React, TypeScript, Supabase com RLS, funções transacionais, testes automáticos | Adequada | Mantida |
| Lista de construção, matrizes, revisões, regras, prévia de importação | Adequada | Mantida, agora em Composição de Torres |
| Rastreabilidade por volume, livro de movimentações sem edição | Adequada | Mantida e ampliada com chegada ao canteiro e consumo |
| Aptidão para montagem | Calculada no navegador, a partir do saldo | Corrigida: calculada e gravada no banco, por torre |
| Torres pendentes | Compartilhavam o mesmo saldo no texto do que faltava | Corrigido: cada volume é destinado a uma torre só |
| Material entregue no canteiro | Era a última etapa; não havia consumo | Corrigido: consumo é etapa própria |
| Estoque | Saldo só de volumes de torre, separado da lista de volumes | Corrigido: consolidado de todo material, somado dos mesmos volumes |
| Ambiente 3D/4D | Quatro telas; torre escolhida uma a uma; trecho de 10 torres | Reorganizado em uma tela com a linha inteira |
| Situação da torre | Nomes e cores diferentes em cada tela | Unificada em uma consulta do banco |
| Navegação | Dashboard como entrada; engenharia misturada a cadastro | Reorganizada; hoje, sete módulos (seção 11) |

## 2. Regras da aptidão

1. As torres são percorridas na ordem da linha. Têm prioridade as que estão em montagem ou montadas e as que já têm todo o material destinado.
2. A torre que fecha com o saldo leva os volumes dela. A que não fecha não leva nada nessa volta.
3. O que sobra é dividido entre as pendentes, na mesma ordem.
4. Só conta volume no pátio, sem divergência e sem reserva para outra torre. O que já saiu para uma torre pertence a ela.
5. Nas estaiadas, o pino entra sempre na conta, pela quantidade de mastros.

O cálculo roda no fim de cada transação que mexe em volumes, reservas, composição, montagem ou pinos, e grava `tower_aptitude`. Ninguém altera essa tabela pela tela.

**Situação:** concluída e em montagem vêm do apontamento; apta, do cálculo; com pendência quando já há material para a torre e falta algum; não iniciada quando não há material ou composição calculada.

**Falta que impede e material destinado a outra torre** são coisas diferentes: a primeira não é atendida nem pelo saldo livre; na segunda há volume no pátio, mas ele foi para uma torre anterior na linha.

## 3. Etapas do material

Recebido → armazenado → reservado → separado → em trânsito → no canteiro → consumido. Saída não é consumo. Concluir a montagem de uma torre consome os volumes dela que estão no canteiro; reabrir desfaz, com registro. Cabos, isoladores e fixadores são consumidos em Estoque e Pátio > Por volume > Ajustar.

Em qualquer material: recebido = disponível + reservado + com divergência + em trânsito + no canteiro + consumido.

## 4. Linha do tempo

Usa datas de recebimento dos volumes que atendem cada torre, saídas, chegadas e apontamentos. A disponibilidade de uma torre é a data do último recebimento que a completou, dentro da alocação atual. Nada é estimado.

## 5. Limitações

- O 3D usa altura, extensão, pernas e mastros de cada torre. Largura do corpo, mísulas e estais são ilustrativos até a engenharia informar as medidas do tipo em Regras por tipo. A treliça é sempre ilustrativa.
- O terreno do 3D é uma faixa que liga as cotas das torres da lista. Não é levantamento topográfico.
- Satélite, nomes e relevo vêm de serviços externos, que recebem a região consultada. O Quadro da linha não usa serviço externo.

## 6. Material só para a torre certa

A compatibilidade é conferida no banco, em gatilhos das tabelas de volumes, reservas e itens de saída. Vale para qualquer tela, importação ou função.

- Volume de um tipo não é lançado, reservado nem expedido para torre de outro tipo.
- Volume do mesmo tipo, mas fora da composição da torre (outra extensão ou perna), também é recusado.
- Com a torre informada no recebimento, o material fica reservado para ela, até o limite que falta.
- Todo volume de torre que sai precisa indicar a torre.
- Lançamento igual na mesma NF (fornecedor, romaneio, material e quantidade) pede confirmação. A importação de planilha reconhece o que já foi digitado e não duplica.

## 7. Romaneio

Cada solicitação tem um romaneio com número sequencial por projeto. O PDF emitido fica guardado. Sem mudança, o sistema devolve o mesmo arquivo; com mudança, emite uma revisão com o mesmo número. Campo sem cadastro sai em branco.

## 8. Liberação e previsão

Torre apta está liberada: ao apontar o início da montagem, o sistema reserva o material dela e registra a liberação automática. Torre incompleta continua exigindo justificativa. A data prevista é informada por quem planeja, uma a uma ou colada do Excel, e nunca é calculada.

## 9. Ambiente 3D único

Satélite e nomes (Esri) sobre o relevo público (Terrain Tiles), com as torres nas coordenadas UTM convertidas pelo sistema de referência do projeto. O sistema compara as cotas da lista com o relevo e avisa quando o fuso está errado; o datum continua vindo da engenharia. Sem sistema de referência, a linha aparece em escala, sem serviço externo.

## 10. Padrão visual e de uso

- **Três áreas:** menu lateral recolhível, barra superior (projeto, contrato e lote, pesquisa, notificações, configurações e usuário) e área de trabalho em toda a largura.
- **Componentes comuns:** `PageTitle`, `Facts`, `Section`, `Document` e `Total` em `src/components/ui.tsx`; `DataTable` em `src/components/DataTable.tsx`. Tela nova usa esses componentes, sem estilo próprio.
- **Tabelas:** cabeçalho fixo, ordenação, filtro por coluna, seleção, páginas, Excel, PDF e ações por linha. A exportação leva as linhas selecionadas ou, sem seleção, as filtradas.
- **Recebimento:** um documento por nota fiscal, com número sequencial por projeto, itens de várias categorias, colagem do Excel e anexos. Grava tudo ou nada em `register_document`.
- **Edição controlada:** depois de salvo, `update_receipt` só altera transportadora, placa, data da entrega, pedido e observações. Quantidade errada se corrige por ajuste auditado.
- **Saída e Expedição:** a mesma ordem vista em duas etapas. Saída cuida de solicitação, separação e romaneio; Expedição, de carregamento, transporte e entrega.

## 11. Operação simplificada

**Menu:** Dashboard, Ambiente 3D/4D, Recebimento, Saída de Materiais, Estoque e Pátio, Relatórios e Administração. Composição e montagem ficam em *Estoque e Pátio > Torres*; projeto, lista, matrizes, regras e cadastro de materiais, em *Administração*. Os endereços antigos redirecionam.

**Cores:** verde, material completo; amarelo, parte do material; vermelho, nenhum volume disponível ou montagem parada; azul, material completo já expedido ou torre em montagem; roxo, concluída; cinza, sem composição calculada. A regra está em `situationOf` (`src/lib/logistics.ts`). Torre com saída parcial e volume em falta continua amarela, para a pendência não sumir.

**Recebimento:** excedente e item fora da matriz geram aviso (`hint = 'extra'`) e entram com `allow_extra`. A torre leva só o que precisa; o resto fica livre. Volume de outro tipo nunca é aceito para a torre.

**Saída:** `register_exit` grava, baixa e registra a movimentação na mesma transação, com a data informada. Não há saída acima do saldo. Volume de torre sai sem torre apenas com motivo. `cancel_shipment` devolve o material e mantém a ordem como cancelada.

**4D:** `aptitude_history` entrega os registros datados e `replay` (`src/lib/twin.ts`) refaz a conta para o dia escolhido, com a mesma prioridade do banco. No dia atual o resultado é igual ao do banco. A composição usada é a vigente hoje.

**Cópia de segurança:** *Administração > Cópia de segurança* baixa um `.zip` com os registros do projeto e guarda data e autor. Não inclui anexos e não é automática.

**Desempenho do 3D:** os pilares da linha são uma só chamada de desenho; os modelos entram só perto da câmera, no máximo 60 por vez.

**Apresentação da linha:** o ambiente tem duas leituras. *Material* usa a regra de cores acima; *Etapa* (`phaseOf`) mostra falta material, completa, programada, expedida, em montagem e concluída. "Programada" é a torre completa com data prevista; como a previsão não tem histórico, no 4D ela conta como completa. O sobrevoo percorre as torres visíveis, na ordem da linha, e para ao tocar no mapa. Em *Camadas* ficam o exagero do relevo e o tamanho das torres, que só mudam o desenho.

**Três vistas:** `/ambiente` (3D Geográfico), `/ambiente/perfil` (Perfil Longitudinal) e `/ambiente/grade` (Grade de Estruturas). Filtros, leitura, data da linha do tempo e torre escolhida ficam na página e valem para as três. O perfil (`src/features/profile.tsx`) tem duas disposições: **em fileiras** (padrão, SVG, tantas torres por fileira quantas couberem) e **contínuo** (canvas, com faixa da linha inteira para andar e escolher trecho). As duas usam o mesmo gerador de barras do 3D (`towerBars`): parte escura é a que está completa, cinza é a que tem algum volume faltando; a barra mostra a situação na cor e o percentual no comprimento. As alturas seguem uma escala única; as distâncias não têm escala. Torre sem medidas na lista aparece como contorno tracejado com "?".

## Fundação e montagem: duas contas de material

- **Fundação** (`tower_civil`): stubs das autoportantes e pinos das estaiadas. **Montagem** (`tower_aptitude`): volumes da matriz mais os pinos. As duas saem da mesma passada (`private.refresh_aptitude`), com um único saldo de pinos: a torre apta para montagem leva os pinos dela, e o restante vai para as demais na ordem da linha. Cada peça conta para uma torre só.
- **Mastros e pinos:** os mastros vêm das colunas da lista de construção; se a lista não traz, são informados uma vez por tipo (`set_tower_foundation`). Pinos por torre = mastros x pinos por mastro (1, salvo cadastro diferente). O campo "quantidade por stub" recusa totais do projeto.
- **Saldo de pinos:** por modelo, sem dono. Pino sem o modelo pedido pela engenharia fica fora da conta e aparece como tal.
- **Stubs:** por posição. A torre só fecha com todas as posições.
- **Saída:** material enviado a uma torre conta para ela. O que sai sem torre definida deixa o saldo do Hub e continua atendendo torres, como expedido, na ordem do cálculo.
- **Dado que falta** vira pendência cadastral (`issue`), nunca zero nem valor presumido.
- **Execução da obra** não entra em nenhuma conta nem na interface. Os apontamentos antigos continuam gravados.

## Lote com mais de um trecho

Cada trecho é uma linha em `lots`, com a própria lista de construção; o estoque é do projeto. Torre de mesmo número em trechos diferentes recebe o código do trecho no nome (`private.tower_name`). A leitura da lista reconhece pórtico com nome próprio na primeira linha e recusa a coluna do tipo igual à do número. A mesma revisão pode ser relida: a leitura anterior fica como substituída.

O trecho aberto (`src/lib/trecho.ts`) é escolhido no topo e vale para Dashboard, Ambiente 3D/4D, Controle de stubs e Estoque por torre. O Dashboard mostra o avanço de material de cada trecho cadastrado, inclusive os que ainda não têm lista. Recebimento, saída e pátio continuam sendo do lote inteiro.
