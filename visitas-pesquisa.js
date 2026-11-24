'use strict';

const CHAVE_DECISAO_VISITA = 'reforcaDecisaoPesquisaAnonima';

function chaveDecisaoDaVisita() {
    return CHAVE_DECISAO_VISITA + ':' + CONTEXTO_ACESSO.sessao.id;
}
const CHAVE_SESSAO_VISITA = 'reforcaSessaoAuthAnonima';
let referenciaVisitaEmAndamento;

async function obterReferenciaVisitaAnonima() {
    if (auth.currentUser || localStorage.getItem('reforcaDispositivoPesquisa') === 'sim'
        || sessionStorage.getItem(chaveDecisaoDaVisita()) !== 'aceitou') return null;
    if (referenciaVisitaEmAndamento) return referenciaVisitaEmAndamento;

    referenciaVisitaEmAndamento = criarOuRetomarVisitaAnonima().catch(erro => {
        referenciaVisitaEmAndamento = null;
        throw erro;
    });
    return referenciaVisitaEmAndamento;
}

async function criarOuRetomarVisitaAnonima() {
    const app = firebase.apps.find(item => item.name === 'visitaPesquisa')
        || firebase.initializeApp(firebaseConfig, 'visitaPesquisa');
    const authVisita = app.auth();
    const banco = app.firestore();
    await authVisita.setPersistence(firebase.auth.Auth.Persistence.SESSION);

    const sessao = CONTEXTO_ACESSO.sessao;
    if (sessionStorage.getItem(CHAVE_SESSAO_VISITA) !== sessao.id && authVisita.currentUser) {
        await authVisita.signOut();
    }
    sessionStorage.setItem(CHAVE_SESSAO_VISITA, sessao.id);
    const usuario = authVisita.currentUser || (await authVisita.signInAnonymously()).user;
    const visita = banco.collection('visitasAnonimas').doc(usuario.uid);
    const contador = banco.collection('controle').doc('visitasAnonimas');

    await banco.runTransaction(async transacao => {
        const registro = await transacao.get(visita);
        if (registro.exists) return;
        const sequencia = await transacao.get(contador);
        const numeroVisita = (sequencia.exists ? sequencia.data().ultimo : 0) + 1;
        const data = firebase.firestore.FieldValue.serverTimestamp();
        transacao.set(contador, { ultimo: numeroVisita });
        transacao.set(visita, {
            ownerUid: usuario.uid,
            numeroVisita,
            consentimentoPesquisa: true,
            perfilComunidade: null,
            iniciouEm: data,
            consentiuEm: data,
            ultimoAcesso: data,
            origem: sessao.origem,
            origemDominio: sessao.origemDominio,
            paginaInicial: sessao.paginaInicial,
            dispositivo: sessao.dispositivo
        });
    });
    return visita;
}

async function registrarConteudoVisitaAnonima(nome = CONTEXTO_ACESSO.conteudo) {
    const visita = await obterReferenciaVisitaAnonima();
    if (!visita) return;
    const chave = encodeURIComponent(nome).replace(/%/g, '_');
    const conteudo = visita.collection('conteudos').doc(chave);
    await visita.firestore.runTransaction(async transacao => {
        const registro = await transacao.get(conteudo);
        const data = firebase.firestore.FieldValue.serverTimestamp();
        if (!registro.exists) {
            transacao.set(conteudo, { conteudo: nome, pagina: CONTEXTO_ACESSO.pagina, acessadoEm: data });
        }
        transacao.update(visita, { ultimoAcesso: data });
    });
}

async function registrarResultadoVisitaAnonima(resultado) {
    const visita = await obterReferenciaVisitaAnonima();
    if (!visita) return;
    identificarResultado(resultado);
    const referencia = visita.collection('resultados').doc(resultado.idResultado);
    const campos = ['idResultado', 'pontuacao', 'jogo', 'tematica', 'modulo', 'nomeModulo',
        'etapa', 'acertos', 'erros', 'totalRespondido', 'percentual', 'concluido', 'respostas'];
    const dados = Object.fromEntries(campos.filter(campo => resultado[campo] !== undefined)
        .map(campo => [campo, resultado[campo]]));
    dados.realizadoEmCliente = resultado.realizadoEmCliente || resultado.realizadoEm || new Date().toISOString();
    dados.realizadoEm = firebase.firestore.FieldValue.serverTimestamp();

    await visita.firestore.runTransaction(async transacao => {
        if (!(await transacao.get(referencia)).exists) transacao.set(referencia, dados);
    });
}

function oferecerParticipacaoAnonima() {
    const aviso = document.createElement('section');
    aviso.className = 'convite-pesquisa-anonima';
    aviso.setAttribute('aria-labelledby', 'titulo-pesquisa-anonima');
    aviso.innerHTML = `
        <h2 id="titulo-pesquisa-anonima">Participar da pesquisa</h2>
        <p>Se você aceitar, a pesquisa do Reforça Libras registrará a origem da visita, o tipo de dispositivo, as páginas abertas e os resultados dos exercícios desta sessão sem cadastro. Você pode usar o site mesmo se preferir recusar.</p>
        <button type="button" data-decisao="aceitou">Aceito participar</button>
        <button type="button" data-decisao="recusou">Continuar sem participar</button>
        <p role="status" hidden></p>`;
    document.body.append(aviso);
    const botoes = [...aviso.querySelectorAll('button')];
    botoes.forEach(botao => botao.addEventListener('click', async () => {
        sessionStorage.setItem(chaveDecisaoDaVisita(), botao.dataset.decisao);
        if (botao.dataset.decisao === 'recusou') {
            aviso.remove();
            return;
        }
        botoes.forEach(item => { item.disabled = true; });
        try {
            await registrarConteudoVisitaAnonima();
            aviso.remove();
        } catch (erro) {
            console.error('Falha no registro da visita da pesquisa:', erro);
            botoes.forEach(item => { item.disabled = false; });
            const status = aviso.querySelector('[role="status"]');
            status.hidden = false;
            status.textContent = 'Não foi possível registrar sua participação. Você pode tentar novamente ou continuar sem participar.';
        }
    }));
}

const pararObservacaoInicialDaVisita = auth.onAuthStateChanged(usuario => {
    pararObservacaoInicialDaVisita();
    if (usuario || !CONTEXTO_ACESSO || localStorage.getItem('reforcaDispositivoPesquisa') === 'sim') return;
    const decisao = sessionStorage.getItem(chaveDecisaoDaVisita());
    if (!decisao) oferecerParticipacaoAnonima();
    if (decisao === 'aceitou') {
        registrarConteudoVisitaAnonima().catch(erro => console.error('Falha no registro da visita da pesquisa:', erro));
    }
});
