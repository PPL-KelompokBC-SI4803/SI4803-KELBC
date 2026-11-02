import static com.kms.katalon.core.checkpoint.CheckpointFactory.findCheckpoint
import static com.kms.katalon.core.testcase.TestCaseFactory.findTestCase
import static com.kms.katalon.core.testdata.TestDataFactory.findTestData
import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
import static com.kms.katalon.core.testobject.ObjectRepository.findWindowsObject
import com.kms.katalon.core.checkpoint.Checkpoint as Checkpoint
import com.kms.katalon.core.cucumber.keyword.CucumberBuiltinKeywords as CucumberKW
import com.kms.katalon.core.mobile.keyword.MobileBuiltInKeywords as Mobile
import com.kms.katalon.core.model.FailureHandling as FailureHandling
import com.kms.katalon.core.testcase.TestCase as TestCase
import com.kms.katalon.core.testdata.TestData as TestData
import com.kms.katalon.core.testng.keyword.TestNGBuiltinKeywords as TestNGKW
import com.kms.katalon.core.testobject.TestObject as TestObject
import com.kms.katalon.core.webservice.keyword.WSBuiltInKeywords as WS
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import com.kms.katalon.core.windows.keyword.WindowsBuiltinKeywords as Windows
import internal.GlobalVariable as GlobalVariable

WebUI.comment('=== TC04: Pencatatan Batch Inbound Gudang (PBI 3 Aron) ===')
WebUI.openBrowser('')
WebUI.maximizeWindow()
WebUI.navigateToUrl(GlobalVariable.BASE_URL)

WebUI.comment('Step 1: Login sebagai Pengelola Gudang')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Login/btn_DemoRole_Gudang'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_Login/btn_DemoRole_Gudang'))
WebUI.click(findTestObject('Object Repository/Page_Login/btn_LoginSubmit'))

WebUI.comment('Step 2: Menuju modul Inventaris & FEFO')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Inbound/btn_OpenInboundModal'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_Inbound/btn_OpenInboundModal'))

WebUI.comment('Step 3: Isi Formulir Inbound Batch Baru')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Inbound/modal_Inbound'), GlobalVariable.TIMEOUT)
WebUI.setText(findTestObject('Object Repository/Page_Inbound/input_BatchCode'), 'LOT-KATALON-2026-X')
WebUI.selectOptionByLabel(findTestObject('Object Repository/Page_Inbound/select_VaccineName'), 'Measles-Rubella (MR)', false)
WebUI.selectOptionByLabel(findTestObject('Object Repository/Page_Inbound/select_Chamber'), 'Gudang Regional Surabaya (Chamber 1)', false)
WebUI.setText(findTestObject('Object Repository/Page_Inbound/input_ExpiryDate'), '2027-12-31')
WebUI.setText(findTestObject('Object Repository/Page_Inbound/input_Quantity'), '4500')

WebUI.comment('Step 4: Simpan Batch ke Inventaris')
WebUI.click(findTestObject('Object Repository/Page_Inbound/btn_SaveInbound'))

WebUI.comment('Step 5: Verifikasi Batch Baru Masuk ke Tabel FEFO')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Inbound/table_Fefo'), GlobalVariable.TIMEOUT)
WebUI.verifyTextPresent('LOT-KATALON-2026-X', false)

WebUI.comment('Step 6: Selesai dan Tutup')
WebUI.click(findTestObject('Object Repository/Page_Dashboard/btn_Logout'))
WebUI.closeBrowser()
