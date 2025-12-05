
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
            
            // 3. Processar CRP (NOVA CHAMADA AQUI)
            const { fatoCRP, newNextId: newNextIdCRP } = transformCRP(loadedData.dadosCRP, municipioMap, nextId);
            nextId = newNextIdCRP; // Atualiza o nextId com o último valor

            // 4. Consolidar Fatos
            const FATO_INDICADORES = [
                ...fatoContas,
                ...fatoIDH,
                ...fatoEducacao,
                ...fatoSaude,
                ...fatoMorteInfantil,
                ...fatoCRP // ADICIONA OS FATOS DO CRP AQUI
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
                const [resEducacao, resSaude, resIDH, resPrestacao, resMorteInfantil, resCRP] = await Promise.all([
                    fetch('./educacao/indicadores_educacao.json'),
                    fetch('./saude/indicadores_saude.json'),
                    fetch('./idh_2010/idh_2010.json'),
                    fetch('./prestacao_contas/prestacao_contas.json'),
                    fetch('./saude/morte_infantil.json'),
                    fetch('./rpps_rgps/crp.json'), // NOVO ARQUIVO CRP.JSON
                ]);

                // Verifica se o status HTTP é OK antes de tentar o .json()
                if (!resEducacao.ok || !resSaude.ok || !resIDH.ok || !resPrestacao.ok || !resMorteInfantil.ok || !resCRP.ok) {
                    throw new Error("Pelo menos um arquivo não pôde ser carregado (HTTP status não OK).");
                }

                // Converte todas as respostas para JSON
                const dadosEducacao = await resEducacao.json();
                const dadosSaude = await resSaude.json();
                const dadosIDH = await resIDH.json();
                const dadosPrestacao = await resPrestacao.json();
                const dadosMorteInfantil = await resMorteInfantil.json(); 
                const dadosCRP = await resCRP.json(); // NOVO DADO

                return { dadosEducacao, dadosSaude, dadosIDH, dadosPrestacao, dadosMorteInfantil, dadosCRP };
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
            const enteFacts = FATO_INDICADORES.filter(f => f.ente === selectedEnte);
            // IDH (só existe em 2010, então busca em todos os exercícios)
            const allIdhFacts = FATO_INDICADORES.find(f => 
                f.ente === selectedEnte && f.nome_indicador === 'IDH'
            );
            const idhText = allIdhFacts && cleanNumber(allIdhFacts.valor) ? cleanNumber(allIdhFacts.valor).toFixed(3) : 'N/D';
            document.getElementById('kpi-idh').textContent = idhText;

            // Julgamento de Contas
            const contasFact = filteredFacts.find(f => f.nome_indicador === 'Julgamento_Prestacao_Contas');
            const julgamentoText = contasFact ? contasFact.valor.toUpperCase() : 'N/D';
            document.getElementById('kpi-julgamento').textContent = julgamentoText;
            const contasCard = document.getElementById('kpi-contas');
            contasCard.className = `kpi-card kpi-result-${julgamentoText.replace(/ /g, '').toUpperCase()}`;

            // Morte Infantil
            const miFact = filteredFacts.find(f => f.nome_indicador === 'Morte_Infantil_Absoluta');
            const miText = miFact && miFact.valor !== null ? miFact.valor.toLocaleString('pt-BR') : 'N/D';

            // Novo Título: Atualiza o ano no título do KPI
            const kpiMorteTitle = document.getElementById('kpi-morte-title');
            if (kpiMorteTitle) { 
                kpiMorteTitle.textContent = `Morte Infantil (Ex. ${selectedExercicio})`;
            }

            document.getElementById('kpi-morte-infantil').textContent = miText;
            
            // LRF Saúde
            const lrfSaudeFact = filteredFacts.find(f => f.nome_indicador === 'Percentual_LRF_Saude');
            const lrfSaudeText = lrfSaudeFact && lrfSaudeFact.valor !== null ? `${lrfSaudeFact.valor.toFixed(2)}%` : 'N/D';
            document.getElementById('kpi-lrf-saude').textContent = lrfSaudeText;
            
            // LRF Educação
            const lrfEducacaoFact = filteredFacts.find(f => f.nome_indicador === 'Percentual_LRF_Educacao');
            const lrfEducacaoText = lrfEducacaoFact && lrfEducacaoFact.valor !== null ? `${lrfEducacaoFact.valor.toFixed(2)}%` : 'N/D';
            document.getElementById('kpi-lrf-educacao').textContent = lrfEducacaoText;

             // CRP
           const crpFact = enteFacts.find(f => f.nome_indicador === 'Situacao_CRP');
    const crpStatus = crpFact && crpFact.valor !== null ? crpFact.valor.toUpperCase() : 'N/D';
    
    document.getElementById('kpi-lrf-crp').textContent = crpStatus;

            // Lógica para cor do card do CRP
            const crpCard = document.getElementById('kpi-crp');
            if (crpCard) {
                let statusClass = 'N/D';
                if (crpStatus === 'VALIDO') statusClass = 'success';
                if (crpStatus === 'VENCIDO') statusClass = 'failure';
                
                crpCard.className = `kpi-card kpi-result-${statusClass.toUpperCase()}`;
            }
                 // CRP Judicial (SIM/NAO) - NOVO KPI
    const JudicialcrpFact = enteFacts.find(f => f.nome_indicador === 'CRP_Judicial');
    const JudicialcrpStatus = JudicialcrpFact && JudicialcrpFact.valor !== null ? JudicialcrpFact.valor.toUpperCase() : 'N/D';
    
    // 1. Inserir o status na tela
    const judicialTextElement = document.getElementById('kpi-lrf-crp-judicial');
    if(judicialTextElement) judicialTextElement.textContent = JudicialcrpStatus;

    // 2. Lógica para cor do card do CRP Judicial (SIM/NÃO)
    const judicialcrpCard = document.getElementById('kpi-crp-judicial');
    if (judicialcrpCard) {
        let statusClass = 'ND';
        // CRP Judicial é "bom" se for NAO, e "alerta" se for SIM
        if (JudicialcrpStatus === 'NÃO' || JudicialcrpStatus === 'NAO') statusClass = 'SUCCESS';
        if (JudicialcrpStatus === 'SIM') statusClass = 'ANALYSIS'; // Usamos ANALYSIS (amarelo) para alerta
        
        judicialcrpCard.className = `kpi-card kpi-result-${statusClass}`;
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
                tableBody.innerHTML = `<tr><td colspan="4">Nenhum dado encontrado para ${selectedEnte}.</td></tr>`;
                return;
            }

            // FUNÇÃO AUXILIAR PARA COR
            const getStatusClass = (status) => {
                if (status === 'FAVORAVEL' || status === 'VALIDO') return 'success';
                if (status === 'EM ANALISE') return 'analysis';
                if (status === 'NAO FAVORAVEL' || status === 'VENCIDO') return 'failure';

                if (status === 'SIM') return 'analysis'; // SIM (Judicial) é um alerta/análise
                if (status === 'NAO') return 'success'; // NAO (Não Judicial) é positivo
                return 'N/D';
            };

            // ======================================
            // 1. INDICADORES DE STATUS (Contas e CRP)
            // ======================================
            
            // Prestação de Contas (Filtrado pelo Exercício selecionado)
            const contasFact = enteFacts.find(f => f.nome_indicador === 'Julgamento_Prestacao_Contas' && f.exercicio === selectedExercicio);
            const contasStatus = contasFact ? contasFact.valor.toUpperCase() : 'N/D';
            
            // Situação CRP (Não filtrado por Exercício, pois só possui 'N/A')
            const crpFact = enteFacts.find(f => f.nome_indicador === 'Situacao_CRP');
            const crpStatus = crpFact ? crpFact.valor.toUpperCase() : 'N/D';

            const crpJudicialFact = enteFacts.find(f => f.nome_indicador === 'CRP_Judicial');
            const crpJudicialStatus = crpJudicialFact ? crpJudicialFact.valor.toUpperCase() : 'N/D';
            
            let fatoTableHTML = `
                <tr>
                    <td>Julgamento de Contas (${contasFact ? contasFact.exercicio : selectedExercicio})</td>
                    <td>Contas</td>
                    <td class="status-cell ${getStatusClass(contasStatus)}">${contasStatus}</td>
                    <td>${contasFact ? contasFact.referencia : 'N/D'}</td>
                </tr>
                <tr>
                    <td>Situação CRP</td>
                    <td>Previdência</td>
                    <td class="status-cell ${getStatusClass(crpStatus)}">${crpStatus}</td>
                    <td>${crpFact ? crpFact.referencia : 'N/D'}</td>
                </tr>
                <tr>
                    <td>CRP Judicial</td>
                    <td>Previdência</td>
                    <td class="status-cell ${getStatusClass(crpJudicialStatus)}">${crpJudicialStatus}</td>
                    <td>${crpJudicialFact ? crpJudicialFact.referencia : 'N/D'}</td>
        </tr>
            
            `
            ;
            
            // ======================================
            // 2. INDICADORES NUMÉRICOS (Filtrado pelo Exercício selecionado)
            // ======================================
            
            const numericFacts = enteFacts.filter(f => 
                f.valor !== null && 
                f.exercicio === selectedExercicio &&
                f.nome_indicador !== 'Julgamento_Prestacao_Contas' && 
                f.nome_indicador !== 'Situacao_CRP' &&
                f.nome_indicador !== 'CRP_Judicial' // Excluir o novo indicador de status
            );
            
            // Adiciona os fatos numéricos (LRF Saúde/Educação, Morte Infantil, IDH)
            numericFacts.forEach(f => {
                const valorFormatado = (f.valor.toFixed(f.nome_indicador === 'IDH' ? 3 : 2))
                                        .replace('.', ',');

                const indicadorNome = f.nome_indicador.replace(/_/g, ' ');

                fatoTableHTML += `
                    <tr>
                        <td>${indicadorNome} (${f.exercicio})</td>
                        <td>${f.tipo_indicador}</td>
                        <td>${valorFormatado}</td>
                        <td>${f.referencia}</td>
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
