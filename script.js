
        // Variáveis de Estado Global
        let consolidatedData = { DIM_MUNICIPIO: [], FATO_INDICADORES: [] };
        let appState = {
            selectedEnte: null,
            selectedExercicio: null,
        };

        let rankingChartInstance = null;
        let trendChartInstance = null;
        let mortalityTrendChartInstance = null;

        // ===============================================
        // FUNÇÕES DE UTILIDADE E LIMPEZA (ETL LÓGICA)
        // ===============================================

        /**
         * Converte strings com vírgula para números.
         */
        function cleanNumber(value) {
            if (value === null || value === undefined) return null;
            if (typeof value === 'number') return value;
            // Tenta substituir vírgula por ponto (necessário para o IDH)
            const cleanStr = String(value).replace(',', '.');
            return isNaN(parseFloat(cleanStr)) ? null : parseFloat(cleanStr);
        }

        /**
         * Cria um ID único para cada município e retorna o nome padronizado.
         */
        function getOrCreateMunicipoId(ente, mapping, nextId) {
            // Remove caracteres especiais para garantir um nome padronizado mais robusto
            const normalizedEnte = ente.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); 
            if (!mapping.has(normalizedEnte)) {
                mapping.set(normalizedEnte, nextId);
                nextId++;
            }
            return { id: mapping.get(normalizedEnte), newNextId: nextId, nome_padrao: ente.trim().toUpperCase() };
        }
        
        // Helper para pegar variáveis CSS
        function varCSS(name, opacity = 1) {
            const color = getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();
            if (opacity === 1) return color;
            // Simplifica para cores RGB (não funciona diretamente com cores em hex)
            // Para simplificar, vou manter apenas as cores sólidas do CSS
            return color;
        }


        // ===============================================
        // FUNÇÕES DE TRANSFORMAÇÃO
        // ===============================================

        /*Normaliza os dados de Esgoto (IES0001).*/

        function transformEsgoto(data, municipioMap, nextId) {
            const fatoEsgoto = [];

            data.forEach(item => {
                // Ignora a linha de total 'Rio de Janeiro'
                if (item.Ente.trim().toUpperCase() === 'RIO DE JANEIRO') return;

                const { id, nome_padrao } = getOrCreateMunicipoId(item.Ente, municipioMap, nextId);
                
                // IES0001 é o indicador de atendimento com rede coletora de esgoto (%)
                fatoEsgoto.push({
                    id_municipio: id,
                    ente: nome_padrao,
                    exercicio: parseInt(item.EXERCICIO),
                    referencia: 'SNIS/Ministério das Cidades',
                    tipo_indicador: 'Saneamento',
                    nome_indicador: 'Atendimento_Esgoto_Percentual',
                    valor: cleanNumber(item.IES0001), // É uma porcentagem
                });
            });

            return fatoEsgoto;
        }
        
        function transformPrestacaoContas(data, municipioMap, nextId) {
            const fatoData = [];
            const dimData = [];

            data.forEach(item => {
                const { id, newNextId, nome_padrao } = getOrCreateMunicipoId(item.Ente, municipioMap, nextId);
                nextId = newNextId;

                // 1. DIM_MUNICIPIO
                if (!dimData.some(d => d.id === id)) {
                    dimData.push({
                        id: id,
                        nome_padrao: nome_padrao,
                        regiao: item.Regiao,
                    });
                }

                // 2. FATO_INDICADORES (Julgamento)
                fatoData.push({
                    id_municipio: id,
                    ente: nome_padrao, // Usa o nome padronizado
                    exercicio: item.Exercicio,
                    referencia: 'Processo Anual',
                    tipo_indicador: 'Contas',
                    nome_indicador: 'Julgamento_Prestacao_Contas',
                    valor: item.Indicador, // Valor é string (FAVORAVEL, CONTRARIO, EM ANALISE)
                    processo_referencia: item.Processo,
                    responsavel: item.Responsavel
                });
            });

            return { fatoData, dimData, newNextId: nextId };
        }

        /**
        * Normaliza os dados do CRP (Certificado de Regularidade Previdenciária).
        */
        function transformCRP(data, municipioMap, nextId) {
            const fatoCRP = [];
            let currentNextId = nextId;

            data.forEach(item => {
                const ente = item.ENTE.trim();
                const situacaoCRP = item['SITUACAO DO CRP'];
                const dataValidade = item['DATA DE VALIDADE'];
                const crpJudicial = item['CRP JUDICIAL'];

                const { id, nome_padrao, newNextId } = getOrCreateMunicipoId(ente, municipioMap, currentNextId);
                currentNextId = newNextId;
                
                // Cria um registro de FATO_INDICADORES para o status do CRP.
                // FATO 1: SITUAÇÃO DO CRP (VALIDO/VENCIDO)
                fatoCRP.push({
                    id_municipio: id,
                    ente: nome_padrao,
                    exercicio: 'N/A', // Não possui ano de referência no arquivo
                    referencia: dataValidade || 'N/A', // Data de validade
                    tipo_indicador: 'Previdência',
                    nome_indicador: 'Situacao_CRP',
                    valor: situacaoCRP, // O valor é a string 'VALIDO' ou 'VENCIDO'
                });

                // FATO 2: CRP É JUDICIAL (SIM/NAO) - NOVO FATO
                fatoCRP.push({
                    id_municipio: id,
                    ente: nome_padrao,
                    exercicio: 'N/A',
                    referencia: dataValidade || 'N/A', 
                    tipo_indicador: 'Previdência',
                    nome_indicador: 'CRP_Judicial', // Novo nome para o indicador
                    valor: crpJudicial, // O valor é a string 'SIM' ou 'NAO'
                });

                    });

            return { fatoCRP, newNextId: currentNextId };
        }

        function transformIDH(data, municipioMap, nextId) {
            const fatoData = [];
            data.forEach(item => {
                const { id, nome_padrao } = getOrCreateMunicipoId(item.Ente, municipioMap, nextId);

                // FATO_INDICADORES (IDH)
                fatoData.push({
                    id_municipio: id,
                    ente: nome_padrao,
                    exercicio: item.Exercicio,
                    referencia: 'Censo',
                    tipo_indicador: 'Social',
                    nome_indicador: 'IDH',
                    valor: cleanNumber(item.IDH),
                });
            });

            return fatoData;
        }

        function transformIndicadoresGerais(data, tipo, municipioMap, nextId) {
            const fatoData = [];

            const indicadoresMap = {
                'Educação': [
                    { source: 'PercentualLRF', target: 'Percentual_LRF_Educacao' },
                    { source: 'IndicadorEducacaoApurado', target: 'Indicador_Educacao_Apurado' },
                    { source: 'DespesaEducacaoApurado', target: 'Despesa_Educacao_Apurada' },
                ],
                'Saúde': [
                    { source: 'PercentualLRF', target: 'Percentual_LRF_Saude' },
                    { source: 'IndicadorSaudeApurado', target: 'Indicador_Saude_Apurado' },
                    { source: 'DespesaSaudeApurado', target: 'Despesa_Saude_Apurada' },
                ]
            };

            const indicadores = indicadoresMap[tipo];

            data.forEach(item => {
                const { id, nome_padrao } = getOrCreateMunicipoId(item.Ente, municipioMap, nextId);

                indicadores.forEach(indicador => {
                    // Cria uma nova linha para cada métrica (Unpivot)
                    fatoData.push({
                        id_municipio: id,
                        ente: nome_padrao,
                        exercicio: item.Exercicio,
                        referencia: item.Referencia,
                        tipo_indicador: tipo,
                        nome_indicador: indicador.target,
                        valor: cleanNumber(item[indicador.source]),
                    });
                });
            });

            return fatoData;
        }

       function transformMorteInfantil(data, municipioMap, nextId) {
            const fatoData = [];
            if (!data || data.length === 0) return fatoData;

            // Itera sobre cada registro no array (cada registro deve ser um ano)
            data.forEach(registroAnual => {
                
                // Garante que o ano seja um número inteiro
                const exercicio = parseInt(registroAnual.LOCALIDADE);

                // Verifica se o ano é válido
                if (isNaN(exercicio)) return;

                for (const key in registroAnual) {
                    // Ignora a chave de ano e chaves de total (ex: RIO DE JANEIRO__1)
                    if (key !== 'LOCALIDADE' && !key.includes('__')) {
                        const ente = key.trim();
                        const valor = cleanNumber(registroAnual[key]);

                        const { id, nome_padrao } = getOrCreateMunicipoId(ente, municipioMap, nextId);

                        fatoData.push({
                            id_municipio: id,
                            ente: nome_padrao,
                            exercicio: exercicio, // Usa o ano extraído
                            referencia: 'Anual',
                            tipo_indicador: 'Saúde',
                            nome_indicador: 'Morte_Infantil_Absoluta',
                            valor: valor,
                        });
                    }
                }
            });
            return fatoData;
        }

        function consolidarDados(loadedData) {
            let nextId = 1;
            const municipioMap = new Map();
            
            // 1. Prestação de Contas (Base para DIM e FATO)
            let { fatoData: fatoContas, dimData: dimMunicipios, newNextId } =
                transformPrestacaoContas(loadedData.dadosPrestacao, municipioMap, nextId);
            nextId = newNextId;

            // 2. Outros Fatos
            const fatoIDH = transformIDH(loadedData.dadosIDH, municipioMap, nextId);
            const fatoEducacao = transformIndicadoresGerais(loadedData.dadosEducacao, 'Educação', municipioMap, nextId);
            const fatoSaude = transformIndicadoresGerais(loadedData.dadosSaude, 'Saúde', municipioMap, nextId);
            const fatoMorteInfantil = transformMorteInfantil(loadedData.dadosMorteInfantil, municipioMap, nextId);
            
            // 3. Processar CRP
            const { fatoCRP, newNextId: newNextIdCRP } = transformCRP(loadedData.dadosCRP, municipioMap, nextId);
            nextId = newNextIdCRP;
            
            // NOVO: Esgoto
            const fatoEsgoto = transformEsgoto(loadedData.dadosEsgoto, municipioMap, nextId);

            // 4. Consolidar Fatos
            const FATO_INDICADORES = [
                ...fatoContas,
                ...fatoIDH,
                ...fatoEducacao,
                ...fatoSaude,
                ...fatoMorteInfantil,
                ...fatoCRP,
                ...fatoEsgoto // ADICIONA OS FATOS DE ESGOTO AQUI
            ].filter(f => f.ente !== 'RIO DE JANEIRO'); // Remove o total do estado, se existir

            // 5. Assegura que o DIM_MUNICIPIO inclua todos os municípios mapeados
            const allEnteNames = Array.from(municipioMap.keys());
            allEnteNames.forEach(nome => {
                const id = municipioMap.get(nome);
                if (!dimMunicipios.some(d => d.id === id)) {
                    // Tenta encontrar a região na FATO_INDICADORES (baseado em Prestação de Contas)
                    const regiaoFact = FATO_INDICADORES.find(f => f.id_municipio === id && f.tipo_indicador === 'Contas');
                    dimMunicipios.push({ id: id, nome_padrao: nome, regiao: regiaoFact ? regiaoFact.regiao : 'N/D' });
                }
            });
            
            // Re-ordena o DIM_MUNICIPIO por nome
            dimMunicipios.sort((a, b) => a.nome_padrao.localeCompare(b.nome_padrao));

            return { DIM_MUNICIPIO: dimMunicipios, FATO_INDICADORES };
        }

        // ===============================================
        // CARREGAMENTO ASSÍNCRONO DOS DADOS (Fetch)
        // ===============================================

        /**
         * Carrega todos os arquivos JSON usando fetch de forma assíncrona.
         */
        async function loadData() {
            try {
                const [resEducacao, resSaude, resIDH, resPrestacao, resMorteInfantil, resCRP, resEsgoto] = await Promise.all([
                    fetch('./educacao/indicadores_educacao.json'),
                    fetch('./saude/indicadores_saude.json'),
                    fetch('./idh_2010/idh_2010.json'),
                    fetch('./prestacao_contas/prestacao_contas.json'),
                    fetch('./saude/morte_infantil.json'),
                    fetch('./rpps_rgps/crp.json'),
                    fetch('./sinisa/esgoto.json'), // NOVO ARQUIVO ESGOTO.JSON
                ]);

                // Verifica se o status HTTP é OK antes de tentar o .json()
                if (!resEducacao.ok || !resSaude.ok || !resIDH.ok || !resPrestacao.ok || !resMorteInfantil.ok || !resCRP.ok || !resEsgoto.ok) {
                    throw new Error("Pelo menos um arquivo não pôde ser carregado (HTTP status não OK).");
                }

                // Converte todas as respostas para JSON
                const dadosEducacao = await resEducacao.json();
                const dadosSaude = await resSaude.json();
                const dadosIDH = await resIDH.json();
                const dadosPrestacao = await resPrestacao.json();
                const dadosMorteInfantil = await resMorteInfantil.json(); 
                const dadosCRP = await resCRP.json();
                const dadosEsgoto = await resEsgoto.json(); // NOVO DADO

                return { dadosEducacao, dadosSaude, dadosIDH, dadosPrestacao, dadosMorteInfantil, dadosCRP, dadosEsgoto };
            } catch (error) {
                console.error("Erro ao carregar dados. Verifique os caminhos e o CORS.", error);
                throw new Error("Falha no carregamento dos dados. Verifique o Console para detalhes.");
            }
        }
        // ===============================================
        // FUNÇÕES DE RENDERIZAÇÃO DO DASHBOARD
        // ===============================================

      function renderFilters() {
            const { DIM_MUNICIPIO, FATO_INDICADORES } = consolidatedData;
            const selectMunicipio = document.getElementById('select-municipio');
            const selectExercicio = document.getElementById('select-exercicio');

            // 1. Municípios
            selectMunicipio.innerHTML = '';
            DIM_MUNICIPIO.forEach(dim => {
                const option = document.createElement('option');
                option.value = dim.nome_padrao;
                option.textContent = dim.nome_padrao;
                selectMunicipio.appendChild(option);
            });
            selectMunicipio.value = appState.selectedEnte;

            // 2. Exercícios
            const allExercicios = [...new Set(FATO_INDICADORES.map(f => f.exercicio))].sort((a, b) => b - a);
            selectExercicio.innerHTML = '';
            allExercicios.forEach(ex => {
                const option = document.createElement('option');
                option.value = ex;
                option.textContent = ex;
                selectExercicio.appendChild(option);
            });
            selectExercicio.value = appState.selectedExercicio;

            // 3. Adiciona Listeners
            selectMunicipio.addEventListener('change', (e) => {
                appState.selectedEnte = e.target.value;
                renderApp();
            });
            selectExercicio.addEventListener('change', (e) => {
                appState.selectedExercicio = parseInt(e.target.value);
                renderApp();
            });
        }

        function renderKPIs() {
                const { FATO_INDICADORES } = consolidatedData;
                const { selectedEnte, selectedExercicio } = appState;

                // Filtra os fatos para o Município e Exercício selecionados
                const filteredFacts = FATO_INDICADORES.filter(f => 
                    f.ente === selectedEnte && f.exercicio === selectedExercicio
                );
                
                // Todos os fatos do Ente (necessário para IDH e CRP, que não têm ano dinâmico)
                const enteFacts = FATO_INDICADORES.filter(f => f.ente === selectedEnte);

                if (enteFacts.length === 0) {
                    // Lógica para limpar os KPIs (importante se nenhum dado for encontrado)
                    document.getElementById('kpi-idh').textContent = 'N/D';
                    document.getElementById('kpi-julgamento').textContent = 'N/D';
                    document.getElementById('kpi-morte-infantil').textContent = 'N/D';
                    document.getElementById('kpi-lrf-saude').textContent = 'N/D';
                    document.getElementById('kpi-lrf-educacao').textContent = 'N/D';
                    
                    // Elementos do CRP
                    const crpCard = document.getElementById('kpi-crp');
                    const crpJudicialCard = document.getElementById('kpi-crp-judicial');
                    if (document.getElementById('kpi-lrf-crp')) document.getElementById('kpi-lrf-crp').textContent = 'N/D';
                    if (document.getElementById('kpi-lrf-crp-judicial')) document.getElementById('kpi-lrf-crp-judicial').textContent = 'N/D';
                    if (crpCard) crpCard.className = 'kpi-card kpi-result-ND';
                    if (crpJudicialCard) crpJudicialCard.className = 'kpi-card kpi-result-ND';

                    // Elementos do Esgoto - NOVO
                    const esgotoCard = document.getElementById('kpi-esgoto');
                    if (document.getElementById('kpi-lrf-esgoto')) document.getElementById('kpi-lrf-esgoto').textContent = 'N/D';
                    if (esgotoCard) esgotoCard.className = 'kpi-card kpi-result-ND';

                    return;
                }
                
                // IDH
                const allIdhFacts = enteFacts.find(f => f.nome_indicador === 'IDH');
                const idhText = allIdhFacts && allIdhFacts.valor !== null ? cleanNumber(allIdhFacts.valor).toFixed(3) : 'N/D';
                document.getElementById('kpi-idh').textContent = idhText.replace('.', ',');

                // Julgamento de Contas
                const contasFact = filteredFacts.find(f => f.nome_indicador === 'Julgamento_Prestacao_Contas');
                const julgamentoText = contasFact ? contasFact.valor.toUpperCase().replace(/ /g, '') : 'N/D';
                document.getElementById('kpi-julgamento').textContent = julgamentoText.replace(/NAOFAVORAVEL/g, 'NÃO FAVORÁVEL');
                const contasCard = document.getElementById('kpi-contas');
                if (contasCard) contasCard.className = `kpi-card kpi-result-${julgamentoText}`;

                // Morte Infantil
                const miFact = filteredFacts.find(f => f.nome_indicador === 'Morte_Infantil_Absoluta');
                const miText = miFact && miFact.valor !== null ? miFact.valor.toLocaleString('pt-BR') : 'N/D';
                const kpiMorteTitle = document.getElementById('kpi-morte-title');
                if (kpiMorteTitle) { 
                    kpiMorteTitle.textContent = `Morte Infantil (Ex. ${selectedExercicio})`;
                }
                document.getElementById('kpi-morte-infantil').textContent = miText;
                
                // LRF Saúde
                const lrfSaudeFact = filteredFacts.find(f => f.nome_indicador === 'Percentual_LRF_Saude');
                const lrfSaudeText = lrfSaudeFact && lrfSaudeFact.valor !== null ? `${lrfSaudeFact.valor.toFixed(2).replace('.', ',')}%` : 'N/D';
                document.getElementById('kpi-lrf-saude').textContent = lrfSaudeText;
                
                // LRF Educação
                const lrfEducacaoFact = filteredFacts.find(f => f.nome_indicador === 'Percentual_LRF_Educacao');
                const lrfEducacaoText = lrfEducacaoFact && lrfEducacaoFact.valor !== null ? `${lrfEducacaoFact.valor.toFixed(2).replace('.', ',')}%` : 'N/D';
                document.getElementById('kpi-lrf-educacao').textContent = lrfEducacaoText;

                // ===================================
                // CRP (Certificado de Regularidade Previdenciária)
                // ===================================
                
                // Situação CRP (VALIDO/VENCIDO)
                const crpSituacaoFact = enteFacts.find(f => f.nome_indicador === 'Situacao_CRP');
                const crpSituacaoStatus = crpSituacaoFact && crpSituacaoFact.valor !== null ? crpSituacaoFact.valor.toUpperCase() : 'N/D';
                
                const kpiCrpElement = document.getElementById('kpi-lrf-crp');
                if(kpiCrpElement) kpiCrpElement.textContent = crpSituacaoStatus;

                // Lógica para cor do card do CRP Situação
                const crpCard = document.getElementById('kpi-crp');
                if (crpCard) {
                    let statusClass = crpSituacaoStatus === 'VALIDO' ? 'SUCCESS' : 
                                    crpSituacaoStatus === 'VENCIDO' ? 'FAILURE' : 
                                    'ND';
                    
                    crpCard.className = `kpi-card kpi-result-${statusClass}`;
                }

                // CRP Judicial (SIM/NAO)
                const JudicialcrpFact = enteFacts.find(f => f.nome_indicador === 'CRP_Judicial');
                const JudicialcrpStatus = JudicialcrpFact && JudicialcrpFact.valor !== null ? JudicialcrpFact.valor.toUpperCase() : 'N/D';
                
                // 1. Inserir o status na tela
                const judicialTextElement = document.getElementById('kpi-lrf-crp-judicial');
                if(judicialTextElement) judicialTextElement.textContent = JudicialcrpStatus;

                // 2. Lógica para cor do card do CRP Judicial (SIM/NÃO)
                const judicialcrpCard = document.getElementById('kpi-crp-judicial');
                if (judicialcrpCard) {
                    let statusClass = 'ND';
                    if (JudicialcrpStatus === 'NÃO' || JudicialcrpStatus === 'NAO') statusClass = 'SUCCESS';
                    if (JudicialcrpStatus === 'SIM') statusClass = 'ANALYSIS'; 
                    
                    judicialcrpCard.className = `kpi-card kpi-result-${statusClass}`;
                }
                
                // ===================================
                // NOVO: ESGOTO (Atendimento com rede coletora)
                // ===================================
                const esgotoFact = filteredFacts.find(f => f.nome_indicador === 'Atendimento_Esgoto_Percentual');
                const esgotoText = esgotoFact && esgotoFact.valor !== null ? `${esgotoFact.valor.toFixed(2).replace('.', ',')}%` : 'N/D';
                
                const kpiEsgotoElement = document.getElementById('kpi-lrf-esgoto');
                if(kpiEsgotoElement) kpiEsgotoElement.textContent = esgotoText;

                const esgotoCard = document.getElementById('kpi-esgoto');
                if (esgotoCard && esgotoFact && esgotoFact.valor !== null) {
                    let statusClass = 'ND';
                    // Meta: > 80% é bom (SUCCESS), > 50% é alerta (ANALYSIS), < 50% é ruim (FAILURE)
                    if (esgotoFact.valor >= 80) statusClass = 'SUCCESS';
                    else if (esgotoFact.valor >= 50) statusClass = 'ANALYSIS';
                    else statusClass = 'FAILURE';

                    esgotoCard.className = `kpi-card kpi-result-${statusClass}`;
                } else if (esgotoCard) {
                    esgotoCard.className = 'kpi-card kpi-result-ND';
                }
            }

       function renderFatoTable() {
    const { FATO_INDICADORES } = consolidatedData;
    const { selectedEnte, selectedExercicio } = appState;
    
    const tableBody = document.getElementById('fato-table-body');
    document.getElementById('current-exercicio').textContent = selectedExercicio;
    tableBody.innerHTML = '';

    // Filtra fatos por ENTE
    const enteFacts = FATO_INDICADORES.filter(f => f.ente === selectedEnte);

    if (enteFacts.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="5">Nenhum dado encontrado para ${selectedEnte}.</td></tr>`;
        return;
    }

    // FUNÇÃO AUXILIAR PARA COR
    const getStatusClass = (status) => {
        if (status === 'FAVORAVEL' || status === 'VALIDO') return 'success';
        if (status === 'EM ANALISE') return 'analysis';
        if (status === 'NAO FAVORAVEL' || status === 'VENCIDO') return 'failure';
        if (status === 'SIM') return 'analysis'; 
        if (status === 'NAO') return 'success'; 
        return 'N/D';
    };

    // FUNÇÃO AUXILIAR PARA FONTE (Com links)
    const getSourceLink = (indicatorName) => {
        const urlSINISA = 'https://indicadores-sinisa-2025.cidades.gov.br/dashboard?modulo=esgoto';
        const urlPNUD = 'http://www.atlasbrasil.org.br/consulta/planilha';
        const urlCONTAS = 'https://dados.tcerj.tc.br/api/v1/prestacao_contas_municipio';
        const urlCRP = 'https://www.gov.br/previdencia/pt-br/assuntos/rpps/estatisticas-e-informacoes-dos-rpps-1/estatisticas-informacoes-dos-rpps';
        const urlSAUDE = 'https://dados.tcerj.tc.br/api/v1/docs#/Municipios/indicadores_saude_api_v1_indicadores_saude_get';
        const urlEDUCACAO = 'https://dados.tcerj.tc.br/api/v1/docs#/Municipios/indicadores_educacao_api_v1_indicadores_educacao_get';
        const urlMORTEIFANTIL = 'https://svs.aids.gov.br/daent/centrais-de-conteudos/paineis-de-monitoramento/mortalidade/infantil-e-fetal/';

        if (indicatorName === 'Atendimento_Esgoto_Percentual') {
            return `<a href="${urlSINISA}" target="_blank">SINISA</a>`;
        }
        if (indicatorName === 'IDH') {
            return `<a href="${urlPNUD}" target="_blank">Atlas Brasil</a>`;
        }
        if (indicatorName === 'Julgamento_Prestacao_Contas') {
            return `<a href="${urlCONTAS}" target="_blank">TCE-RJ</a>`;
        }
        if (indicatorName === 'Situacao_CRP' || indicatorName === 'CRP_Judicial') {
             return `<a href="${urlCRP}" target="_blank">Ministério da Previdência</a>`; 
        }
        if (indicatorName === 'Percentual_LRF_Saude' || indicatorName === 'Despesa_Saude_Apurado' || indicatorName === 'Indicador_Saude_Apurado') {
             return `<a href="${urlSAUDE}" target="_blank">TCE-RJ</a>`;
        }
        if (indicatorName === 'Percentual_LRF_Educacao' || indicatorName === 'Despesa_Educacao_Apurado' || indicatorName === 'Indicador_Educacao_Apurado') {
             return `<a href="${urlEDUCACAO}" target="_blank">TCE-RJ</a>`;
        }
        if (indicatorName === 'Morte_Infantil_Absoluta') {
             return `<a href="${urlMORTEIFANTIL}" target="_blank">DATASUS</a>`; 
        }
        return 'N/D';
    };

    // ======================================
    // 1. INDICADORES DE STATUS (Contas, CRP Situação e CRP Judicial)
    // ======================================
    
    // Prestação de Contas
    const contasFact = enteFacts.find(f => f.nome_indicador === 'Julgamento_Prestacao_Contas' && f.exercicio === selectedExercicio);
    const contasStatus = contasFact ? contasFact.valor.toUpperCase() : 'N/D';
    
    // Situação CRP (VALIDO/VENCIDO)
    const crpSituacaoFact = enteFacts.find(f => f.nome_indicador === 'Situacao_CRP');
    const crpSituacaoStatus = crpSituacaoFact ? crpSituacaoFact.valor.toUpperCase() : 'N/D';

    // CRP Judicial (SIM/NAO)
    const crpJudicialFact = enteFacts.find(f => f.nome_indicador === 'CRP_Judicial');
    const crpJudicialStatus = crpJudicialFact ? crpJudicialFact.valor.toUpperCase() : 'N/D';
    
    let fatoTableHTML = `
        <tr>
            <td>Julgamento de Contas (${contasFact ? contasFact.exercicio : selectedExercicio})</td>
            <td>Contas</td>
            <td class="status-cell ${getStatusClass(contasStatus)}">${contasStatus}</td>
            <td>${contasFact ? contasFact.referencia : selectedExercicio}</td>
            <td>${getSourceLink('Julgamento_Prestacao_Contas')}</td> 
        </tr>
        <tr>
            <td>Situação CRP</td>
            <td>Previdência</td>
            <td class="status-cell ${getStatusClass(crpSituacaoStatus)}">${crpSituacaoStatus}</td>
            <td>${crpSituacaoFact ? crpSituacaoFact.referencia : 'N/D'}</td>
            <td>${getSourceLink('Situacao_CRP')}</td> 
        </tr>
        <tr>
            <td>CRP Judicial</td>
            <td>Previdência</td>
            <td class="status-cell ${getStatusClass(crpJudicialStatus)}">${crpJudicialStatus}</td>
            <td>${crpJudicialFact ? crpJudicialFact.referencia : 'N/D'}</td>
            <td>${getSourceLink('CRP_Judicial')}</td> 
        </tr>
    `;
    
    // ======================================
    // 2. INDICADORES NUMÉRICOS
    // ======================================
    
    const numericFacts = enteFacts.filter(f => 
        f.valor !== null && 
        (f.exercicio === selectedExercicio || f.nome_indicador === 'IDH') && // IDH não precisa de filtro por ano
        f.nome_indicador !== 'Julgamento_Prestacao_Contas' && 
        f.nome_indicador !== 'Situacao_CRP' &&
        f.nome_indicador !== 'CRP_Judicial' 
    );
    
    // Adiciona os fatos numéricos
    numericFacts.forEach(f => {
        const valorFormatado = (f.valor.toFixed(f.nome_indicador === 'IDH' ? 3 : 2))
                                .replace('.', ',');

        const indicadorNome = f.nome_indicador.replace(/_/g, ' ');

        fatoTableHTML += `
            <tr>
                <td>${indicadorNome} (${f.exercicio})</td>
                <td>${f.tipo_indicador}</td>
                <td>${valorFormatado}</td>
                <td>${f.exercicio}</td>
                <td>${getSourceLink(f.nome_indicador)}</td>
            </tr>
        `;
    });

    tableBody.innerHTML = fatoTableHTML;
}

        // ===============================================
        // FUNÇÕES DE GRÁFICOS (CHART.JS)
        // ===============================================

        const TOP_N_RANKING = 5; 

        function renderRankingChart() {
            if (rankingChartInstance) { rankingChartInstance.destroy(); }
            
            const { FATO_INDICADORES } = consolidatedData;
            const { selectedExercicio, selectedEnte } = appState;

            // 1. Filtrar e ordenar os dados
            const rankingData = FATO_INDICADORES.filter(f => 
                f.exercicio === selectedExercicio && f.nome_indicador === 'Percentual_LRF_Saude' && f.valor !== null
            ).sort((a, b) => b.valor - a.valor);

            // 2. Limitar aos TOP N para performance
            const displayData = rankingData.slice(0, Math.min(rankingData.length, TOP_N_RANKING));

            // Adiciona o município selecionado se não estiver no Top N
            if (!displayData.some(d => d.ente === selectedEnte)) {
                const selectedEnteData = rankingData.find(d => d.ente === selectedEnte);
                if (selectedEnteData) {
                    displayData.push(selectedEnteData);
                }
            }

            const labels = displayData.map(d => d.ente);
            const values = displayData.map(d => d.valor);
            const colors = displayData.map(d => d.ente === selectedEnte ? varCSS('primary') : varCSS('secondary', 0.8));
            
            rankingChartInstance = new Chart(document.getElementById('rankingChart'), {
                type: 'bar',
                data: {
                    labels: labels,
                    datasets: [{
                        label: 'Percentual LRF Saúde',
                        data: values,
                        backgroundColor: colors,
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false, 
                    indexAxis: 'x', 
                    plugins: {
                        legend: { display: false },
                        title: { display: true, text: `Top ${displayData.length} em LRF Saúde (${selectedExercicio})` }
                    },
                    scales: {
                        // Eixo Y (vertical) agora é o valor (%)
                        y: { 
                            beginAtZero: true,
                            title: { display: true, text: 'Percentual LRF (%)' }
                        },
                        // Eixo X (horizontal) agora são os municípios
                        x: {
                            title: { display: true, text: 'Município' }
                        }
                    }
                }
            });
        }
        
        function renderTrendChart() {
            if (trendChartInstance) { trendChartInstance.destroy(); }
            
            const { selectedEnte } = appState;
            const allFacts = consolidatedData.FATO_INDICADORES;

            // 1. Filtrar dados LRF Saúde e Educação para o município selecionado
            const filteredData = allFacts.filter(f => f.ente === selectedEnte && 
                (f.nome_indicador === 'Percentual_LRF_Saude' || f.nome_indicador === 'Percentual_LRF_Educacao') && f.valor !== null
            );

            // 2. Agrupar por Exercício
            const seriesData = filteredData.reduce((acc, curr) => {
                if (!acc[curr.exercicio]) acc[curr.exercicio] = {};
                acc[curr.exercicio][curr.nome_indicador] = curr.valor;
                return acc;
            }, {});

            const sortedExercicios = Object.keys(seriesData).sort((a, b) => a - b);
            
            const saudeData = sortedExercicios.map(ex => seriesData[ex]['Percentual_LRF_Saude']);
            const educacaoData = sortedExercicios.map(ex => seriesData[ex]['Percentual_LRF_Educacao']);

            trendChartInstance = new Chart(document.getElementById('trendChart'), {
                type: 'line',
                data: {
                    labels: sortedExercicios,
                    datasets: [
                        {
                            label: 'LRF Saúde',
                            data: saudeData,
                            borderColor: varCSS('secondary'),
                            tension: 0.1,
                            fill: false,
                        },
                        {
                            label: 'LRF Educação',
                            data: educacaoData,
                            borderColor: varCSS('primary'),
                            tension: 0.1,
                            fill: false,
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        title: { display: true, text: `Série Histórica LRF para ${selectedEnte}` }
                    },
                    scales: {
                        y: {
                            beginAtZero: false,
                            min: 0, // Inicia em 0%
                            title: { display: true, text: 'Percentual LRF (%)' }
                        },
                        x: {
                            title: { display: true, text: 'Exercício (Ano)' }
                        }
                    }
                }
            });
        }

        function renderMortalityTrendChart() {
            if (mortalityTrendChartInstance) { mortalityTrendChartInstance.destroy(); }
            
            const { selectedEnte } = appState;
            const allFacts = consolidatedData.FATO_INDICADORES;

            // 1. Filtrar dados de Morte Infantil para o município selecionado
            const filteredData = allFacts.filter(f => 
                f.ente === selectedEnte && 
                f.nome_indicador === 'Morte_Infantil_Absoluta' && 
                f.valor !== null
            );

            // 2. Agrupar e ordenar por Exercício
            const seriesData = filteredData.reduce((acc, curr) => {
                // Armazena o valor da mortalidade por ano
                acc[curr.exercicio] = curr.valor;
                return acc;
            }, {});

            const sortedExercicios = Object.keys(seriesData).sort((a, b) => a - b);
            
            const mortalityData = sortedExercicios.map(ex => seriesData[ex]);

            mortalityTrendChartInstance = new Chart(document.getElementById('mortalityTrendChart'), {
                type: 'line',
                data: {
                    labels: sortedExercicios,
                    datasets: [
                        {
                            label: 'Morte Infantil (Absoluta)',
                            data: mortalityData,
                            borderColor: varCSS('failure'), 
                            tension: 0.1,
                            fill: false,
                            pointRadius: 5, 
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        title: { display: true, text: `Morte Infantil para ${selectedEnte}` }
                    },
                    scales: {
                        y: {
                            beginAtZero: true,
                            title: { display: true, text: 'Casos Absolutos' }
                        },
                        x: {
                            title: { display: true, text: 'Exercício (Ano)' }
                        }
                    }
                }
            });
        }

        /**
         * Executa todas as funções de renderização
         */
        function renderApp() {
            renderFilters();
            renderKPIs();
            renderFatoTable();
            renderRankingChart();
            renderTrendChart();
            renderMortalityTrendChart();
        }

        /**
         * Função de inicialização: carrega, transforma e renderiza.
         */
        async function init() {
            // Indica que o carregamento está em andamento
            document.getElementById('fato-table-body').innerHTML = '<tr><td colspan="4">Carregando e processando dados...</td></tr>';
            
            try {
                // 1. Carrega os dados de forma assíncrona (usando fetch)
                const loadedData = await loadData();

                // 2. ETL: Normaliza e Consolida os dados em memória
                consolidatedData = consolidarDados(loadedData);
                
                // 3. Definir o estado inicial
                const allEnteNames = consolidatedData.DIM_MUNICIPIO.map(d => d.nome_padrao);
                const allExercicios = [...new Set(consolidatedData.FATO_INDICADORES.map(f => f.exercicio))]
                    .filter(ex => ex !== 'N/A') // Remove 'N/A' que pode vir do CRP
                    .sort((a, b) => b - a);

                if (allEnteNames.length > 0) {
                    appState.selectedEnte = allEnteNames[0]; // Seleciona o primeiro município em ordem alfabética como padrão
                }
                if (allExercicios.length > 0) {
                    appState.selectedExercicio = allExercicios[0]; // Seleciona o ano mais recente como padrão
                }

                // 4. Renderiza o dashboard
                renderApp();

            } catch (error) {
                console.error("Erro fatal na inicialização:", error);
                document.getElementById('fato-table-body').innerHTML = `<tr><td colspan="4" style="color: red;">${error.message}. Verifique o console para mais detalhes.</td></tr>`;
            }
        }

        // Inicia a aplicação
        init();
