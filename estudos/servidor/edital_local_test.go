package main

import (
	"encoding/json"
	"strings"
	"testing"
)

const editalExemplo = `ESTADO DE SANTA CATARINA
POLÍCIA MILITAR DE SANTA CATARINA
EDITAL Nº 001/2026 – CONCURSO PÚBLICO PARA O CARGO DE SOLDADO
O Comandante-Geral da Polícia Militar de Santa Catarina torna pública a abertura de concurso público, que será executado pelo Instituto AOCP, para provimento de 500 (quinhentas) vagas no cargo de Soldado da Polícia Militar, e formação de cadastro reserva.
1.2 Do total de vagas, 5% serão reservadas às pessoas com deficiência e 20% aos candidatos negros.
2.1 A remuneração inicial do cargo de Soldado será de R$ 6.123,45 (seis mil cento e vinte e três reais).
3.4 O valor da taxa de inscrição será de R$ 120,00 (cento e vinte reais).
5.1 A prova objetiva terá duração de 4 (quatro) horas e será composta de 60 (sessenta) questões de múltipla escolha, com 5 (cinco) alternativas cada.
QUADRO DE PROVAS
Disciplina Questões Peso Pontos
Língua Portuguesa 12 1 12
Direito Penal 10 2 20
Direito Constitucional 10 2 20
Noções de Informática 8 1 8
Raciocínio Lógico 10 1 10
Conhecimentos Gerais de Santa Catarina 10 1 10
5.9 Será eliminado o candidato que for surpreendido portando aparelho celular durante a prova.
5.10 Não será permitida a entrada do candidato após o fechamento dos portões.
6. DO TESTE DE APTIDÃO FÍSICA (TAF), de caráter eliminatório
6.1 Corrida de 12 minutos: masculino: 2.400 metros; feminino: 2.000 metros;
6.2 Barra fixa: masculino: 5 repetições; feminino: 15 segundos em suspensão;
6.3 Abdominal em 1 minuto: masculino: 35 repetições; feminino: 30 repetições;
7. Da avaliação psicológica, de caráter eliminatório. 8. Do exame médico, eliminatório. 9. Da investigação social.
10. CRITÉRIOS DE DESEMPATE a) maior idade; b) maior nota em Direito Penal; c) maior nota em Língua Portuguesa.
ANEXO I – CRONOGRAMA
Publicação do edital 15/12/2026
Período de inscrições 16/12/2026 a 20/01/2027
Solicitação de isenção da taxa 16/12/2026 a 22/12/2026
Data provável da prova objetiva 08/03/2027
Divulgação do gabarito preliminar
09/03/2027
Teste de aptidão física 10/05/2027
Resultado final 30/07/2027
ANEXO II – CONTEÚDO PROGRAMÁTICO
LÍNGUA PORTUGUESA: 1. Compreensão e interpretação de textos. 2. Ortografia oficial. 3. Crase. 4. Concordância verbal e nominal.
DIREITO PENAL: 1. Aplicação da lei penal. 2. Do crime. 3. Da imputabilidade penal.
`

func TestAnaliseLocal(t *testing.T) {
	a := analiseLocal(editalExemplo)
	j, _ := json.MarshalIndent(a, "", " ")
	s := string(j)
	conf := func(cond bool, msg string) {
		if !cond {
			t.Errorf("%s\n%s", msg, s)
		}
	}
	conf(a["banca"] == "Instituto AOCP", "banca")
	conf(strings.Contains(a["orgao"].(string), "Polícia Militar"), "órgão")
	c := a["cargos"].([]map[string]any)[0]
	conf(c["vagas"] == "500", "vagas")
	conf(c["salario"] == "R$ 6.123,45", "salário")
	conf(c["vagas_pcd"] == "5%" && c["vagas_negros"] == "20%", "cotas")
	conf(a["taxa_inscricao"] == "R$ 120,00", "taxa")
	po := a["prova_objetiva"].(map[string]any)
	conf(po["questoes_total"] == "60" && po["duracao"] == "4h" && po["alternativas"] == "5", "prova objetiva")
	conf(len(po["disciplinas"].([]map[string]any)) == 6, "6 disciplinas")
	cr := a["cronograma"].([]map[string]any)
	tem := func(ev, data string) bool {
		for _, x := range cr {
			if strings.Contains(x["evento"].(string), ev) && x["data"] == data {
				return true
			}
		}
		return false
	}
	conf(tem("Período de inscrições", "2026-12-16") && tem("Último dia", "2027-01-20"), "inscrições")
	conf(tem("prova objetiva", "2027-03-08"), "prova")
	conf(tem("Divulgação do gabarito", "2027-03-09"), "gabarito na linha de cima")
	conf(len(cr) <= 10, "sem datas soltas")
	taf := a["taf"].(map[string]any)
	pr := taf["provas"].([]map[string]any)
	conf(len(pr) >= 3 && pr[0]["masculino"] == "2.400 metros" && pr[0]["feminino"] == "2.000 metros", "TAF")
	conf(len(a["etapas"].([]map[string]any)) >= 5, "etapas")
	cp := a["conteudo_programatico"].([]map[string]any)
	conf(len(cp) == 2 && len(cp[0]["topicos"].([]string)) == 4, "conteúdo")
	conf(len(a["pontos_de_atencao"].([]string)) >= 2, "atenção")
	conf(len(a["criterios_desempate"].([]string)) == 3, "desempate")
}
