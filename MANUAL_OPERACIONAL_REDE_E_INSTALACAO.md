# Manual Operacional de Homologação, Rede Interna e Atualização Obrigatória
## PCP Industrial — Labella Sports (`SISTEMA-PRODUCAO` v2.2.0)

> [!IMPORTANT]
> **Priorização Operacional Imediata (Rede Interna Labella Sports):**
> - **Acesso Principal via Navegador (Recomendado):** `http://192.168.15.15:4000`
> - **Download do Instalador Atualizado (`v2.2.0`):** `http://192.168.15.15:4000/download/instalador`
> - **Consulta de Versão Publicada:** `http://192.168.15.15:4000/api/app-version`
> - **Caminho Local do Instalador no Servidor:** `C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\dist-installer\Instalador-PCP-Labella-Sports.exe` (`293.376 bytes` | `FileVersion: 2.2.0.0` | SHA-256: `6e7961a802ed508c24b08d311ffc1a09c0d300b943eee3fbe05860e7fdbea5ac`)
> - **Executável do Aplicativo (`PCP-Industrial-Labella.exe`):** `142.848 bytes` | `FileVersion: 2.2.0.0` | SHA-256: `8cf68f49e4f1f86ed6de262de0926d6010bb314707a460ea73d466eb77db8ae7`

---

## 1. Acesso Prioritário pelo Navegador na Rede Interna

Enquanto as pendências administrativas de infraestrutura e assinatura digital do executável são concluídas pela equipe de TI, **priorize o uso imediato pelo navegador** em todas as estações da fábrica:

1. Em qualquer computador conectado à sub-rede `192.168.15.0/24`, abra o **Microsoft Edge** ou **Google Chrome**.
2. Acesse `http://192.168.15.15:4000`.
3. A interface oficial compilada (com a logo oficial `logo PCP.svg`, aba com ícone oficial e WebSockets em tempo real) será carregada diretamente do servidor central.
4. Faça login com o e-mail corporativo e a senha individual rotacionada.

---

## 2. Atualização Obrigatória ao Abrir o Aplicativo Windows

O cliente desktop (`desktop-client\Launcher.cs`, compilado em `PCP-Industrial-Labella.exe` e distribuído via `desktop-client\Installer.cs`) realiza verificação obrigatória em toda abertura **antes** de abrir a janela do PCP:

### A. Fluxo de Verificação e Decisão do Operador
1. Ao abrir pelo Menu Iniciar ou Área de Trabalho, o aplicativo consulta `GET /api/app-version` (sem cache) e compara separadamente:
   - **`webVersion`** (versão publicada da interface web) vs. `appliedWebVersion` registrada na estação;
   - **`desktopVersion`** (versão publicada do executável Windows) vs. `appliedDesktopVersion` registrada na estação.
2. **Estação já atualizada:** abre imediatamente a janela dedicada do PCP sem exibir janelas intermediárias.
3. **Atualização disponível:** exibe obrigatoriamente a janela com a logo oficial e a mensagem:
   > **“Uma nova versão do PCP Industrial está disponível. Deseja atualizar agora?”**
   - **“Sim, atualizar agora”** — aplica a atualização correspondente, preserva `serverUrl` e todas as configurações de `config.json`, registra a nova versão **somente após a conclusão validada** e abre o PCP em seguida.
   - **“Não, fechar”** — encerra imediatamente o aplicativo **sem abrir a tela de login** e sem alterar a versão registrada, voltando a perguntar na próxima abertura enquanto a atualização estiver pendente.
4. **Falha de rede, consulta ou aplicação:** exibe a janela de erro com o motivo detalhado e os botões **“Tentar novamente”** e **“Fechar”** (além de acesso à configuração de IP), mantendo a instalação anterior 100% intacta.

### B. Controle Independente: Interface Web vs. Executável Windows
- **Quando apenas `webVersion` muda** (em `backend\version-manifest.json`): após clicar em *“Sim, atualizar agora”*, o cliente valida a disponibilidade do HTML publicado, limpa apenas o cache HTTP temporário do perfil dedicado, grava o novo `appliedWebVersion` preservando as configurações da estação e abre a nova interface publicada. **Já está 100% operacional hoje em produção.**
- **Quando `desktopVersion` muda:** o cliente baixa o pacote em área temporária isolada (`%TEMP%`), confere o tamanho e o **checksum criptográfico `SHA-256`** e valida a **assinatura digital Authenticode via `WinVerifyTrust`** contra uma identidade confiável antes de executar o instalador com backup/rollback automático.

> [!WARNING]
> **Pendência Técnica — Distribuição Automática do Executável (`.exe`) e Troca Sem Bloqueio (`2.1.0` → `2.2.0`):**
> O binário atual de `Instalador-PCP-Labella-Sports.exe` (`2.2.0`) **não possui assinatura digital Authenticode**, pois não há certificado Code Signing instalado no servidor. Por segurança estrita:
> - `autoExeDistributionEnabled` está definido como `false` em `backend\version-manifest.json` (com trava automática em `backend\src\utils\appVersion.ts` que impede ativar sem assinatura PE válida).
> - **Troca gradual sem bloquear estações já instaladas (`2.1.0` → `2.2.0`):**
>   - Estações que ainda rodam o executável `2.1.0` recebem automaticamente a nova interface web `2.2.0` ao clicar em *“Sim, atualizar agora”* sem serem bloqueadas pela falta de assinatura do `.exe` (o servidor aplica compatibilidade `legacyCompatibleDesktopVersion: "2.1.0"` enquanto `autoExeDistributionEnabled` for `false`).
>   - A partir da versão `2.2.0`, o próprio `Launcher.cs` também trata qualquer nova `desktopVersion` com `autoExeDistributionEnabled = false` como atualização manual não bloqueante, mantendo o bloqueio rigoroso quando `autoExeDistributionEnabled = true` e a assinatura/hash falham.
>   - **Como atualizar manualmente as estações para `2.2.0`:** baixe `http://192.168.15.15:4000/download/instalador` e execute `Instalador-PCP-Labella-Sports.exe` sobre a instalação existente (o instalador preserva automaticamente a URL configurada do servidor, a logo oficial e o login por abertura).
> - **O que falta para habilitar o auto-update de `.exe` em produção:**
>   1. Emitir um certificado **Code Signing Authenticode** confiável nas estações Windows (CA Comercial OV/EV ou CA Corporativa Interna do Active Directory distribuída no *Trusted Root Certification Authorities* das estações via GPO).
>   2. Assinar `dist-installer\Instalador-PCP-Labella-Sports.exe` (e `PCP-Industrial-Labella.exe`) com `Set-AuthenticodeSignature` ou `signtool.exe`.
>   3. Copiar o instalador assinado para `backend\public\Instalador-PCP-Labella-Sports.exe`, preencher `trustedSignerThumbprint` / `trustedSignerSubject` e alterar `autoExeDistributionEnabled` para `true` em `backend\version-manifest.json`.

---

## 3. Status Real da Rede, Firewall, Boot e Credenciais

### A. Diagnóstico de Inicialização, Firewall do Windows e Boot Pré-Login

#### 1. Diagnóstico e Resolução do Erro `uv_os_get_passwd ENOMEM`
- **Causa Identificada:** Quando executado em segundo plano ou sob contas de serviço sem perfil interativo completo carregado (ou ao inicializar no arranque do Windows), o executável `tsx` importava internamente o módulo `temporary-directory`, que aciona `os.userInfo()`. No Windows, a chamada subjacente `uv_os_get_passwd` falhava com `ENOMEM`, impedindo a inicialização do processo antes de abrir a porta 4000.
- **Solução Definitiva Implementada:**
  - O backend agora possui build de produção pré-compilado em JavaScript nativo (`backend\dist\server.js`) gerado via `tsc`.
  - O inicializador [iniciar-servidor-servico.bat](file:///C:/Users/label/.gemini/antigravity/scratch/SISTEMA-PRODUCAO/iniciar-servidor-servico.bat) e o comando `npm start` executam diretamente com Node.js puro (`node dist\server.js`), eliminando completamente o `tsx` no ambiente do servidor.
  - O servidor sobe em menos de 1 segundo, consome apenas ~45MB de memória e opera com estabilidade total.

#### 2. Firewall do Windows e Inicialização no Boot (Confirmados em 27/11/2026)

| Item | Status Atual Verificado | Evidência / Próximo Teste |
| :--- | :--- | :--- |
| **Bloqueio de Sub-rede na Aplicação (`Subnet Guard`)** | **Ativo** em `backend\src\server.ts` (rejeita com `HTTP 403` qualquer IP fora de `192.168.15.0/24` / loopback) | Validado em produção e testes automatizados. |
| **Regras Efetivas do Windows Firewall (Porta 4000 / `node.exe`)** | **CONCLUÍDO E VALIDADO (27/11/2026):** todas as 6 regras efetivas (`PCP Industrial - Servidor Central (Porta 4000)`, `Node.js Program Files (Porta 4000)`, `Node.js JavaScript Runtime` TCP/UDP e `node.exe` TCP/UDP) estão habilitadas com `RemoteIP: LocalSubnet,192.168.15.0/24` e `Travessia da borda: Não`. | Relatório salvo em `backend\logs\firewall_status.log` e auditado via `netsh`. |
| **Serviço/Tarefa de Inicialização no Boot Pré-Login** | **CONCLUÍDO E REGISTRADO (27/11/2026):** tarefa `\PCPIndustrial_ServidorCentral` habilitada (`Na inicialização do sistema`, conta `SISTEMA`, tempo de execução ilimitado — sem limite de 72h, tolerante a bateria e reinício automático em falhas), apontando para `iniciar-servidor-servico.bat` (`node dist/server.js`). | Relatório salvo em `backend\logs\boot_setup_status.log`. **Pendência operacional:** em janela combinada com a equipe, reiniciar o servidor sem fazer login no Windows e validar `http://192.168.15.15:4000/api/health` a partir de outra estação. |

#### 3. Diagnóstico de Conexão na Outra Estação (Checklist de Rede)
Se a outra estação física da rede apresentar erro de conexão ou o aviso do PCP de que o servidor está indisponível:
1. **Verificação de Isolamento de Wi-Fi (AP Isolation):** Se a outra estação estiver conectada via Wi-Fi, garanta que o roteador não esteja com o recurso *Client Isolation / AP Isolation* ativado (que isola os dispositivos sem fio, impedindo que falem com os computadores cabeados). Caso esteja, conecte a estação via cabo Ethernet ou desative o AP Isolation no roteador da fábrica.
2. **Perfil de Rede no Windows da Estação:** Verifique se o perfil de rede no Windows da estação está configurado como **"Rede Particular (Privada)"** em vez de "Rede Pública". Redes públicas bloqueiam a comunicação e descoberta local.
3. **Teste no Navegador da Estação:** Antes de abrir o aplicativo, abra o navegador e acesse:
   `http://192.168.15.15:4000/api/health`
   Ao receber o JSON `{"status":"ok",...}`, acesse `http://192.168.15.15:4000` para carregar o sistema e abrir o aplicativo instalado.

### B. Cofre Restrito e Nova Rotação de Credenciais
- O arquivo em texto puro `CONFIDENCIAL_CREDENCIAIS_USUARIOS.txt` foi **integralmente removido da pasta do repositório** e padrões `*CREDENCIAIS*` / `CONFIDENCIAL_*` foram bloqueados no `.gitignore`.
- Como as credenciais anteriores haviam sido geradas na raiz do projeto, foi executada **nova rotação completa de senhas e PINs** (`backend\scripts\rotate-credentials.ts`) para todos os 18 usuários ativos.
- O novo arquivo foi gravado **fora do repositório**, em:
  `C:\Users\label\AppData\Local\LabellaSports\CredenciaisRestritas\CREDENCIAIS_INDIVIDUAIS_PCP.txt`
- Permissões NTFS restritas aplicadas e verificadas via `icacls` (`/inheritance:r`), permitindo acesso exclusivamente a `DESKTOP-O91RD43\label`, `AUTORIDADE NT\SISTEMA` e `BUILTIN\Administradores`. Nenhuma senha ou PIN consta neste manual.

---

## 4. Preservação do Backup Pré-Limpeza e Revisão dos Registros Removidos

> [!CAUTION]
> **Governança de Dados Operacionais:**
> Qualquer nova exclusão ou restauração na base operacional `backend\prisma\dev.db` **exige autorização prévia formal**. Atualmente `dev.db` preserva intactas as 9 cotações legítimas (`ORC-2026-00001` a `ORC-2026-00009`) e as 4 OPs legítimas (`OP - 2001` a `OP - 2004`).

### A. Backup Anterior à Limpeza Preservado
- **Identificador:** `full_backup_2026-11-24_162359`
- **SHA-256 do Banco (`database.db`):** `fea0d9444da40ab367047778e5fd95c9fe52bd62d9f7538c34435dc3b78c9e2f` (`528.384 bytes`, integridade SQLite: `ok`)
- **Proteção contra Expurgo:** Travado com `.preserve` e espelhado integralmente em `backend\backups_preservados\full_backup_2026-11-24_162359_PRE_LIMPEZA`.

### B. Relação Completa para Revisão — Cotações Removidas (`ORC-2026-00010` a `00013`)

| Código | Criada em (UTC) | Cliente / Time | Vendedor / Designer | Status antes da remoção | Qtd / Orçamento | Grade & Personalizações | OP Vinculada |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`ORC-2026-00010`** | `2026-11-24 15:37:25` | `Gremio Esportivo Rede Local 2026` (Contato: Carlos Diretor) | Marcos Vendedor (`vendedor@fabrica.com`) / Sem designer | `NOVA_SOLICITACAO` | `10 pçs` / R$ 850,00 | Camiseta Dry Fit LAN: Masc M (2 - LUCAS #10), Masc G (2 - MARCOS #07), Fem P (3 - ANA #05), Inf 8ANOS (3 - LEO #09) | — |
| **`ORC-2026-00011`** | `2026-11-24 15:43:30` | `Gremio Esportivo Rede Local 2026` (Contato: Carlos Diretor) | Marcos Vendedor / Ana Designer (`designer@fabrica.com`) | `CONVERTIDA_VENDA` | `10 pçs` / R$ 850,00 | Camiseta Dry Fit LAN: Masc M (2 - LUCAS #10), Masc G (2 - MARCOS #07), Fem P (3 - ANA #05), Inf 8ANOS (3 - LEO #09) | `OP - 2005` |
| **`ORC-2026-00012`** | `2026-11-24 15:48:15` | `Gremio Esportivo Rede Local 2026` (Contato: Carlos Diretor) | Marcos Vendedor / Ana Designer (`designer@fabrica.com`) | `CONVERTIDA_VENDA` | `10 pçs` / R$ 850,00 | Camiseta Dry Fit LAN: Masc M (2 - LUCAS #10), Masc G (2 - MARCOS #07), Fem P (3 - ANA #05), Inf 8ANOS (3 - LEO #09) | `OP - 2006` |
| **`ORC-2026-00013`** | `2026-11-24 15:50:40` | `Gremio Esportivo Rede Local 2026` (Contato: Carlos Diretor) | Marcos Vendedor / Ana Designer (`designer@fabrica.com`) | `CONVERTIDA_VENDA` | `10 pçs` / R$ 850,00 | Camiseta Dry Fit LAN: Masc M (2 - LUCAS #10), Masc G (2 - MARCOS #07), Fem P (3 - ANA #05), Inf 8ANOS (3 - LEO #09) | `OP - 2007` |

### C. Relação Completa para Revisão — Ordens de Produção Removidas (`OP - 2005` a `2007`)

| Nº da OP | Criada em (UTC) | Cotação Origem | Título / Produto | Qtd | Status OP / SAC | Lote & Setor no momento da remoção | Entrega Prometida |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`OP - 2005`** | `2026-11-24 15:43:31` | `ORC-2026-00011` | `Gremio Esportivo Rede Local 2026 - 10 pcs` (Uniformes Personalizados) | `10` | `ACTIVE` / `PENDING_REVIEW` | `OP - 2005 - 1/1` (`WAITING` em `4 - SAC Interno`, 1 mov.) | `20/12/2026` |
| **`OP - 2006`** | `2026-11-24 15:48:16` | `ORC-2026-00012` | `Gremio Esportivo Rede Local 2026 - 10 pcs` (Uniformes Personalizados) | `10` | `ACTIVE` / `PENDING_REVIEW` | `OP - 2006 - 1/1` (`WAITING` em `4 - SAC Interno`, 1 mov.) | `20/12/2026` |
| **`OP - 2007`** | `2026-11-24 15:50:40` | `ORC-2026-00013` | `Gremio Esportivo Rede Local 2026 - 10 pcs` (Uniformes Personalizados) | `10` | `ACTIVE` / `APPROVED` | `OP - 2007 - 1/1` (`WAITING` em `5 - Pré-Diagramação`, 2 movs.) | `20/12/2026` |

### D. Validação de Recuperação de Backup e Procedimento Oficial para Próximas Migrações Prisma

#### 1. Teste de Recuperação de Desastre Validado (01/12/2026)
- **Backup completo validado:** `full_backup_2026-12-01_195001` (`34 arquivos`, `1.216.820.229 bytes`, criado online via `VACUUM INTO` sem interromper o servidor piloto).
- **Restauração isolada comprovada (`restoreBackupToIsolatedDirectory`):** `34/34` arquivos validados por checksum SHA-256, `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = 0`.
- **Abertura real via HTTP na cópia restaurada (instância isolada apontando para `database.db` e `uploads/` restaurados):**
  - **Ficha aberta:** `ORC-2026-00001` (`HTTP 200` em `/api/quotations/:id` e `/api/universal-sheet/quotations/:id`).
  - **OP aberta:** `OP - 2001` (`Fênix Dourada - 10 pcs`, `HTTP 200` em `/api/universal-sheet/orders/:opId` e `/api/production-orders/:opId/batches`).
  - **Anexo aberto e baixado:** `CARIOCA PACK GFX-2021.psd` (`371.205.289 bytes`, SHA-256 `d65943f88f3ae88718b214ca3f5af32912ceee725a79041930465a33036437de` idêntico byte a byte ao arquivo restaurado em disco).

#### 2. Como Aplicar as Próximas Migrações do Prisma Sem Reaplicar Alterações Existentes
Como a base operacional `backend\prisma\dev.db` foi inicializada historicamente sem a tabela `_prisma_migrations` (e recebeu a migração `20261130000000_add_user_sectors_and_soft_delete` diretamente no SQLite), **antes** de executar `npx prisma migrate deploy` em uma futura atualização de schema, execute uma única vez o **baseline** (sempre após backup completo verificado e ensaio em cópia!):

1. **Faça backup completo verificável:**
   ```powershell
   cd C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\backend
   npm run backup
   npm run backup:verify
   ```
2. **Ensaie primeiro em uma cópia isolada** (`%TEMP%\copia_dev.db`) com `DATABASE_URL="file:C:/.../copia_dev.db"`.
3. **Na janela de manutenção (com o serviço parado), registre o baseline das 10 migrações já presentes no schema atual sem reaplicar SQL:**
   ```powershell
   $migs = @(
     "20261102000000_init",
     "20261103000000_add_dispatch_manifest",
     "20261103000001_add_sewing_receipt",
     "20261103000002_add_quality_inspection",
     "20261103000003_add_sector14_expedicao",
     "20261103000004_add_customer_seller_id",
     "20261103000005_add_catalog_products",
     "20261118000000_add_custom_quotation_fields",
     "20261118120000_add_min_qty_pin_auth",
     "20261130000000_add_user_sectors_and_soft_delete"
   )
   foreach ($m in $migs) { npx.cmd prisma migrate resolve --applied $m }
   npx.cmd prisma migrate status   # Deve confirmar: Database schema is up to date!
   ```
4. **Aplique somente as migrações futuras:**
   ```powershell
   npx.cmd prisma migrate deploy
   ```
   > **Comprovado em cópia isolada (01/12/2026):** após o baseline das 10 migrações existentes, `prisma migrate status` confirmou `Database schema is up to date!`, `prisma migrate deploy` não reaplicou nenhuma migração anterior e, ao adicionar uma 11ª migração simulada (`20261202000000_drill_future_column`), apenas a 11ª migração foi aplicada com `PRAGMA integrity_check = ok`, `0` erros de chave estrangeira e 100% dos registros preservados.

---

## 5. Testes Comprovados e Roteiro na Segunda Máquina Física

### A. Testes Comprovados Automaticamente neste Ambiente (`v2.2.0` — 01/12/2026)
1. **Suíte Automatizada UI/E2E de Atualização Obrigatória (`desktop-client\test-mandatory-update.ps1`)** — **100% Aprovada**:
   - **Estação já atualizada (`2.2.0` / `2.2.0`):** consultou `/api/app-version` com `clientDesktop=2.2.0` e abriu o PCP diretamente sem prompt.
   - **Atualização apenas da interface (`2.2.0` → `2.2.1`) com clique em “Não, fechar” e depois “Sim, atualizar agora”:** exibiu o texto exato *“Uma nova versão do PCP Industrial está disponível. Deseja atualizar agora?”*, bloqueou login em “Não, fechar”, perguntou novamente na reabertura e aplicou `2.2.1` preservando `config.json`.
   - **Falha de consulta de versão (`HTTP 503`):** validou **“Fechar”** e recuperação imediata com **“Tentar novamente”**.
   - **Segurança em produção (executável sem assinatura Authenticode com `autoExeDistributionEnabled=true`):** barrou a instalação e preservou o binário `2.2.0` intacto.
   - **Modo manual sem bloqueio (`autoExeDistributionEnabled=false`) e compatibilidade real `2.1.0` → `2.2.0`:** comprovado com o binário real `2.1.0` que a estação já instalada atualiza a interface web para `2.2.0` e abre normalmente sem bloqueio enquanto o instalador desktop permanece manual.
   - **Upgrade completo do executável (`2.2.0` → `2.3.0`) assinado em sandbox:** validou bloqueio de SHA-256 divergente e upgrade completo assinado para `FileVersion 2.3.0.0` preservando `config.json`.
2. **Suíte Completa de Backend e Fluxos Multi-Perfil Isolados (`npm test` — 31 suítes em `test.db` + `test_uploads`)** — **100% Aprovada**, incluindo:
   - `test/session-relogin-and-sector-restrictions.test.ts`: relogin imediato no **mesmo segundo** da revogação (`sessionManager.ts` + API + Socket.IO, preservando login por abertura) e validação de 1 acesso permitido + 1 bloqueado para Gestor restrito (`SAC_INTERNO` + `IMPRESSAO`) em downloads (`/api/files/*`, inclusive URL direta `?token=`), painel gerencial (`/api/dashboard/overview`), auditoria (`/api/audit-logs`), setores (`/api/sectors`, `/operators`), ficha universal (`/api/universal-sheet/*`), cotações, lotes/histórico e relatórios setoriais, preservando acesso total de `ADMIN` e `Gestor Geral`.
   - `test/realtime-gestor-delete-user.test.ts`: tempo real entre duas estações (produção, reconexão Socket.IO, despache Setor 11 → Setor 12), Gestor multi-setor (API/Socket) + preservação de gestores legados, e exclusão auditada de usuários pelo Admin com revogação imediata da outra estação.
   - `test/mandatory-update-manifest.test.ts`: manifesto `2.2.0`, compatibilidade `2.1.0` → `2.2.0` e SHA-256 idêntico ao `/download/instalador`.
   - `test/end-to-end-pipeline.test.ts`: **44/44** testes aprovados de ponta a ponta (Setores 01 a 14 + retrabalho + HMAC).
3. **Validação E2E Real em Duas Instâncias Isoladas do Microsoft Edge (DOM + Socket.IO sem F5)** — **100% Aprovada**:
   - **Produção (Setor 05 → Setor 06):** movimentação na Estação A removeu automaticamente o lote da fila de origem e o exibiu na fila de destino na Estação B sem apertar `F5`.
   - **Despache (Setor 11 → Setor 12):** despache na Estação A removeu o lote do Setor 11 e o exibiu automaticamente na fila da Costura (Setor 12) na Estação B sem apertar `F5`.
   - **Painel Admin UI (Gestor Multi-Setor + Excluir Usuário):** criação de Gestor com `SAC Interno` + `Impressão`, exibição na lista, restauração exata dos checkboxes ao editar, restrição visual das abas na Estação B, confirmação de exclusão com Nome e E-mail e revogação imediata da Estação B para a tela de login.
4. **Suíte Automatizada E2E de Login por Abertura no Microsoft Edge (`desktop-client\test-login-por-abertura-edge.ps1` com instalador `2.2.0`)** — **100% Aprovada**: isolamento por `launchId`, sessão mantida em minimizar/F5, fechamento pelo `X` sem afetar outras janelas do Edge e exigência obrigatória de novo login na reabertura.
5. **Migração de Banco Validada e Aplicada em `backend\prisma\dev.db` (`20261130000000_add_user_sectors_and_soft_delete`):**
   - Ensaiada em cópia isolada de `dev.db` antes de tocar na base operacional (`PRAGMA integrity_check: ok`, `0` erros de FK, contagens preservadas).
   - Backup completo pré-migração criado e verificado: `full_backup_2026-12-01_135807` (`32 arquivos`, `1.215.044.810 bytes`, `32/32` SHA-256 válidos, SQLite `ok`).
   - Aplicada em `backend\prisma\dev.db` adicionando `UserSector` e `User.deletedAt` / `User.deletedById`, preservando integralmente todos os registros (`20` usuários, `14` setores, `9` cotações, `4` OPs, `183` auditorias) e mantendo o acesso amplo dos gestores legados até alteração explícita pelo Administrador.

---

## 6. Arquitetura de Login por Abertura do Aplicativo Windows

Para garantir conformidade estrita com o padrão de segurança operacional da fábrica sem comprometer a usabilidade dos operadores no chão de fábrica:

### A. Isolamento por Execução (`LaunchProfiles`)
- Cada inicialização acionada pelo atalho ou Menu Iniciar gera um identificador único universal (`launchId` no formato GUID) e inicializa o Microsoft Edge em modo de aplicativo (`--app`) apontando para um perfil temporário exclusivo em:
  `%LOCALAPPDATA%\LabellaSports\PCPIndustrial\LaunchProfiles\run_<timestamp>_<launchId>`
- Parâmetros rígidos de isolamento do Chromium: `--no-first-run --no-default-browser-check --disable-restore-session-state --disable-background-mode --disable-sync`.
- **Efeito:** Mesmo que o operador mantenha janelas pessoais do Edge abertas na estação, ou feche e reabra o PCP repetidas vezes, cada abertura do PCP é completamente estanque e independente.

### B. Ciclo de Vida da Sessão e Tolerância Operacional
- **Token no Frontend:** O token de autenticação (`pcp_auth_token`) não é gravado em `localStorage`. Fica isolado em `sessionStorage` e atrelado ao `launchId` daquela aba/janela.
- **Minimizar / Trocar de tela / Bloquear Windows:** Como o processo da janela permanece vivo, a sessão permanece ativa normalmente.
- **Recarregamento acidental ou intencional (`F5`):** Ao descarregar a página (`pagehide`), um sinal beacon é despachado para `/api/auth/window-unload`, registrando uma tolerância temporária de 12 segundos. Quando o navegador recarrega o app, a revalidação imediata com `/api/auth/me` cancela o descarregamento e restaura a aba ativa que estava em uso.
- **Fechamento pelo `X` ou Desligamento:** A janela é encerrada. Se o usuário abrir novamente pelo atalho, um novo `launchId` é gerado, o perfil anterior não é restaurado e a tela de login é **obrigatoriamente exibida**.
- **Renovação Transparente:** Quando a janela ganha foco (`window.focus` ou `visibilitychange`), o frontend verifica se o token está próximo da expiração e renova transparentemente via `/api/auth/refresh` sem desconectar o operador.
- **Revogação Instantânea:** Se o usuário clicar em **“Sair”** ou se um Administrador desativar o usuário no painel de Usuários, a sessão é revogada na memória do servidor e a conexão WebSocket do Socket.IO é imediatamente encerrada emitindo `session_revoked`, redirecionando a tela para o login.

---

## 7. Pendências Físicas / Administrativas Antes da Liberação para Toda a Equipe

Como este ambiente possui acesso apenas à máquina servidora (`192.168.15.15`) e não possui acesso físico/remoto a uma segunda estação Windows nem autorização para reiniciar o servidor sem agendamento, restam apenas **2 validações presenciais** antes de liberar o uso para toda a equipe:

### A. Homologação Presencial em Dois Computadores Físicos
1. **Computador 1 (Navegador):** acessar `http://192.168.15.15:4000` autenticado com um perfil (ex.: operador do setor de origem ou Administrador).
2. **Computador 2 (Aplicativo instalado v2.2.0):** baixar e instalar manualmente `http://192.168.15.15:4000/download/instalador` (mantendo `autoExeDistributionEnabled: false`), conferir a logo oficial nos atalhos, abrir pelo Menu Iniciar e autenticar com perfil distinto (ex.: operador do setor de destino ou Costura).
3. **Checklist de validação cruzada:**
   - [ ] Movimentar um lote em produção na Estação 1 e confirmar que sai da fila de origem e aparece na fila de destino na Estação 2 **sem apertar `F5`**.
   - [ ] Realizar um despache no Setor 11 e confirmar o aparecimento imediato na fila da Costura (Setor 12) **sem apertar `F5`**.
   - [ ] Baixar um anexo a partir da estação e confirmar abertura íntegra.
   - [ ] Fechar o aplicativo pelo `X` na Estação 2, reabrir pelo atalho e confirmar que exige **novo login**.
   - [ ] Com uma conta de teste logada na Estação 2, excluí-la pelo Administrador na Estação 1 e confirmar desconexão imediata da Estação 2.

### B. Teste de Reinício Pré-Login do Servidor (Em Horário Combinado)
1. Combinar uma janela de parada de 2 minutos com a equipe e **reiniciar o Windows** na máquina servidora (`192.168.15.15`).
2. **Antes de alguém fazer login no Windows do servidor**, ir à segunda estação física, rodar `Test-NetConnection 192.168.15.15 -Port 4000`, abrir `http://192.168.15.15:4000/api/health` e abrir o aplicativo PCP confirmando que o login funciona normalmente.
3. Aprovados os itens **A** e **B**, liberar o uso do `SISTEMA-PRODUCAO` v2.2.0 para toda a equipe da fábrica.
