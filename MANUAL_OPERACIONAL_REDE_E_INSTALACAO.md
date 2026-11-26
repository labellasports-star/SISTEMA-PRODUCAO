# Manual Operacional de Homologação, Rede Interna e Atualização Obrigatória
## PCP Industrial — Labella Sports (`SISTEMA-PRODUCAO` v2.1.0)

> [!IMPORTANT]
> **Priorização Operacional Imediata (Rede Interna Labella Sports):**
> - **Acesso Principal via Navegador (Recomendado):** `http://192.168.15.15:4000`
> - **Download do Instalador Atualizado (`v2.1.0`):** `http://192.168.15.15:4000/download/instalador`
> - **Consulta de Versão Publicada:** `http://192.168.15.15:4000/api/app-version`
> - **Caminho Local do Instalador no Servidor:** `C:\Users\label\.gemini\antigravity\scratch\SISTEMA-PRODUCAO\dist-installer\Instalador-PCP-Labella-Sports.exe` (`292.864 bytes` | SHA-256: `269dc049e4c8b5fc1e06cabad4713ef4d2a23a72a6a7cb79491798c3b34261de`)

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
> **Pendência Técnica — Distribuição Automática do Executável (`.exe`):**
> O binário atual de `Instalador-PCP-Labella-Sports.exe` **não possui assinatura digital Authenticode**, pois não há certificado Code Signing instalado no servidor. Por segurança estrita:
> - `autoExeDistributionEnabled` está definido como `false` em `backend\version-manifest.json` (com trava automática em `backend\src\utils\appVersion.ts` que impede ativar sem assinatura PE válida).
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

#### 2. Firewall do Windows e Conectividade entre Estações
A sessão atual opera sob conta Windows padrão sem elevação (`IsAdmin: False`). Abaixo está o diagnóstico exato:

| Item | Status Atual Verificado | Ação Necessária do Administrador (UAC) |
| :--- | :--- | :--- |
| **Bloqueio de Sub-rede na Aplicação (`Subnet Guard`)** | **Ativo** em `backend\src\server.ts` (rejeita com `HTTP 403` qualquer IP fora de `192.168.15.0/24` / loopback) | Nenhuma ação adicional. |
| **Regras Efetivas do Windows Firewall (Porta 4000 / `node.exe`)** | **Regra ativa existente:** o binário `C:\Users\label\AppData\Local\Programs\nodejs\node.exe` já possui permissão de entrada no Firewall do Windows (perfis Particular e Público). O script prioriza esse binário, liberando conexões de rede imediatamente. | Executar como Administrador: [configurar-firewall-labella.bat](file:///C:/Users/label/.gemini/antigravity/scratch/SISTEMA-PRODUCAO/configurar-firewall-labella.bat) para criar a regra de porta dedicada (TCP 4000) e restringir o escopo estritamente à sub-rede da fábrica `192.168.15.0/24,LocalSubnet`. |
| **Serviço/Tarefa de Inicialização no Boot Pré-Login** | **Script corrigido e validado com Node nativo** ([iniciar-servidor-servico.bat](file:///C:/Users/label/.gemini/antigravity/scratch/SISTEMA-PRODUCAO/iniciar-servidor-servico.bat)); **registro no Agendador pendente de UAC** (`PCPIndustrial_ServidorCentral` ainda não registrada) | 1. Executar como Administrador: [configurar-inicio-boot.bat](file:///C:/Users/label/.gemini/antigravity/scratch/SISTEMA-PRODUCAO/configurar-inicio-boot.bat).<br>2. Em janela combinada com a equipe, reiniciar o servidor sem fazer login no Windows e validar `http://192.168.15.15:4000/api/health` a partir de outra estação. |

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

---

## 5. Testes Comprovados e Roteiro na Segunda Máquina Física

### A. Testes Comprovados Automaticamente neste Ambiente
1. **Suíte Automatizada UI/E2E de Atualização Obrigatória (`desktop-client\test-mandatory-update.ps1`)** — **100% Aprovada**:
   - **Estação já atualizada (`2.1.0` / `2.1.0`):** consultou `/api/app-version` e abriu o PCP diretamente sem prompt.
   - **Atualização apenas da interface (`2.1.0` → `2.1.1`) com clique em “Não, fechar”:** exibiu o texto exato *“Uma nova versão do PCP Industrial está disponível. Deseja atualizar agora?”*, encerrou sem abrir login e manteve `2.1.0`.
   - **Reabertura e clique em “Sim, atualizar agora” (interface web):** voltou a perguntar na abertura seguinte, aplicou `2.1.1`, preservou `serverUrl` e configurações customizadas da estação e abriu o PCP.
   - **Falha de consulta de versão (`HTTP 503`):** exibiu erro com botões **“Tentar novamente”** e **“Fechar”**; confirmou encerramento seguro em *“Fechar”* e recuperação imediata ao clicar em *“Tentar novamente”*.
   - **Segurança em produção (executável sem assinatura Authenticode):** barrou a instalação antes de modificar arquivos e preservou o binário `2.1.0` com hash idêntico.
   - **Upgrade completo do executável (`2.1.0` → `2.2.0`) assinado em ambiente de teste isolado:** validou bloqueio de hash `SHA-256` divergente (preservando `2.1.0`) e upgrade completo com assinatura válida (*“Sim, atualizar agora”*), atualizando o binário em disco para `2.2.0.0`, preservando `config.json`, gravando a versão somente ao concluir e abrindo o PCP.
2. **Suíte Completa de Backend e Fluxos Multi-Perfil Isolados (`npm test`)** — **100% Aprovada** em `test.db` + `test_uploads`, incluindo `test/mandatory-update-manifest.test.ts`, bloqueio de edição pós-conversão, movimentação de OPs por setor, download de anexos e preservação total do hash SHA-256 de `dev.db`.
3. **Instalação Local e Entrega de `/download/instalador`:** confirmado download de `292.864 bytes` com `SHA-256` idêntico ao publicado em `/api/app-version` (`269dc049e4c8b5fc1e06cabad4713ef4d2a23a72a6a7cb79491798c3b34261de`), registro `DisplayVersion = 2.1.0` e atalhos com ícone multi-resolução `app.ico`.
4. **Suíte Automatizada E2E de Login por Abertura no Microsoft Edge (`desktop-client\test-login-por-abertura-edge.ps1`)** — **100% Aprovada**:
   - Isolamento efetivo com instâncias independentes de navegador;
   - Sessão mantida ao minimizar/restaurar e durante recarregamento com `F5` (via `Page.reload` DevTools Protocol);
   - Fechamento da janela pelo `X` encerra o app sem afetar outras janelas abertas do Edge;
   - Reabertura pelo atalho gera novo identificador de execução (`launchId`) e exige **obrigatoriamente novo login**, bloqueando reaproveitamento de token.
5. **Suíte de Testes Unitários e Integração de Sessões (`backend\test\login-per-launch-session.test.ts`)** — **7/7 Testes Aprovados**:
   - Vínculo estrito de sessão entre `sessionId`, `launchId` e token JWT;
   - Compartilhamento de sessão transparente entre chamadas REST e handshakes Socket.IO;
   - Tolerância inteligente a `F5` (janela de grace period de 12s via `navigator.sendBeacon` e `/api/auth/window-unload`);
   - Renovação transparente de token via `/api/auth/refresh` ao retomar foco (`visibilitychange`/`window.focus`);
   - Revogação imediata em cascata ao clicar em “Sair” (`/api/auth/logout`) e ao desativar conta ou alterar senha pelo Administrador (`revokeAllUserSessions`).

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

## 7. Pendência Física: Homologação Presencial no Segundo Computador
Como este ambiente possui acesso apenas à máquina servidora (`192.168.15.15`), **falta acesso físico a uma segunda estação Windows na rede** para executar presencialmente a última etapa visual entre dois computadores físicos:

1. **Computador 1 (Navegador):** acessar `http://192.168.15.15:4000` com um perfil (ex.: Vendedor ou Gestor).
2. **Computador 2 (Conta Windows comum):** baixar `http://192.168.15.15:4000/download/instalador`, instalar `Instalador-PCP-Labella-Sports.exe`, conferir a logo oficial nos atalhos da Área de Trabalho, Menu Iniciar e Barra de Tarefas, abrir pelo Menu Iniciar e autenticar com perfil distinto (ex.: SAC Interno ou setor fabril).
3. **Validação cruzada:** confirmar que cada usuário visualiza a fila do seu setor, movimentar uma OP autorizada (ou em janela de homologação autorizada), validar atualização instantânea via Socket.IO nas duas telas e testar o download de anexos.
